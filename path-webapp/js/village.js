// Village page — GM tracker for the Village in the Mist.
// Catalog: the-path-campaign/locations/village-in-the-mist/ (area cards, layout.yaml, upgrades.yaml).
// Live data (day, upgrade status, extensions, log) is stored per campaign in localStorage.

const VILLAGE_DIR = '../the-path-campaign/locations/village-in-the-mist/';
const KEY_CAMPAIGNS = 'village:campaigns';
const KEY_SAVE = 'village:save:';
const SAVE_VERSION = 1;
const REMIND_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
const SNOOZE_MS = 24 * 60 * 60 * 1000;
const MAX_SNAPSHOTS = 10;
const STATUS_RANK = { built: 0, progress: 1, available: 2 };

const BASE = { areas: {}, upgrades: {}, order: [] };
let storageOK = true;
let campaigns = null;
let save = null;
let M = null;
let spy = null;

const $ = id => document.getElementById(id);
const esc = v => escapeHtml(String(v ?? ''));
const attr = v => escapeAttr(v);
const clone = o => JSON.parse(JSON.stringify(o));
const isFlexible = u => u && (u.target === 'any' || u.target === 'any-dwelling');
const isNumeric = v => typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()));
const phaseLabel = p => (p === 'dawn' ? 'Dawn' : 'Dusk');
const normStat = v => (v && typeof v === 'object' && !Array.isArray(v)) ? { label: v.label || null, value: v.value } : { label: null, value: v };
const slugify = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
const uniqueId = (base, taken) => { let id = base, n = 2; while (taken(id)) id = `${base}-${n++}`; return id; };

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function storageFail() {
  storageOK = false;
  $('storage-banner').classList.remove('hidden');
}
function lsRead(key) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
  catch (e) { storageFail(); return null; }
}
function lsWrite(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { storageFail(); return false; }
}
function lsRemove(key) {
  try { localStorage.removeItem(key); } catch (e) { storageFail(); }
}

function emptySave() {
  return {
    version: SAVE_VERSION,
    extensions: { areas: {}, upgrades: {}, layout: [] },
    state: { day: 1, phase: 'dawn', seq: 0, upgrades: {}, checks: {}, log: [], snapshots: [] },
    lastExported: null,
    snoozeUntil: null,
  };
}
function normalizeSave(raw) {
  const s = emptySave();
  if (!raw || typeof raw !== 'object') return s;
  const ex = raw.extensions || {};
  s.extensions.areas = ex.areas && typeof ex.areas === 'object' ? ex.areas : {};
  s.extensions.upgrades = ex.upgrades && typeof ex.upgrades === 'object' ? ex.upgrades : {};
  s.extensions.layout = Array.isArray(ex.layout) ? ex.layout : [];
  Object.assign(s.state, raw.state || {});
  for (const k of ['upgrades', 'checks']) if (!s.state[k] || typeof s.state[k] !== 'object') s.state[k] = {};
  for (const k of ['log', 'snapshots']) if (!Array.isArray(s.state[k])) s.state[k] = [];
  s.state.day = Number(s.state.day) || 1;
  if (s.state.phase !== 'dusk') s.state.phase = 'dawn';
  s.lastExported = raw.lastExported || null;
  s.snoozeUntil = raw.snoozeUntil || null;
  return s;
}
function loadCampaigns() {
  campaigns = lsRead(KEY_CAMPAIGNS);
  if (!campaigns || !Array.isArray(campaigns.list) || !campaigns.list.length) campaigns = { list: ['My Village'], current: 'My Village' };
  if (!campaigns.list.includes(campaigns.current)) campaigns.current = campaigns.list[0];
  save = normalizeSave(lsRead(KEY_SAVE + campaigns.current));
}
function persist() {
  lsWrite(KEY_CAMPAIGNS, campaigns);
  lsWrite(KEY_SAVE + campaigns.current, save);
}
function commit() {
  persist();
  compute();
  render();
}
function addLog(text) {
  save.state.log.push({ day: save.state.day, phase: save.state.phase, text });
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

async function loadBase() {
  // layout.yaml and upgrades.yaml have fixed names, so they are always fetched, even if a
  // cached content index predates them. Area cards are discovered through the index.
  const files = [...new Set(['layout.yaml', 'upgrades.yaml', ...(await discoverYamlFiles(VILLAGE_DIR))])];
  await Promise.all(files.map(async file => {
    try {
      const res = await fetch(VILLAGE_DIR + file);
      if (!res.ok) return;
      const data = jsyaml.load(await res.text());
      if (file === 'layout.yaml') BASE.order = (data && data.order) || [];
      else if (file === 'upgrades.yaml') for (const u of (data && data.upgrades) || []) { if (u && u.id) BASE.upgrades[u.id] = u; }
      else if (file.endsWith('-card.yaml') && data && data.name) BASE.areas[file.replace(/-card\.yaml$/, '')] = data;
    } catch (e) {
      console.warn(`Failed to load ${file}:`, e);
    }
  }));
}

// ---------------------------------------------------------------------------
// Model: everything shown is computed from catalog + extensions + state facts.
// ---------------------------------------------------------------------------

const statusOf = id => (save.state.upgrades[id] || {}).status || 'available';

function compute() {
  const areas = {}, upgrades = {}, source = {};
  for (const [id, a] of Object.entries(BASE.areas)) { areas[id] = a; source[`area:${id}`] = 'base'; }
  for (const [id, a] of Object.entries(save.extensions.areas)) { source[`area:${id}`] = BASE.areas[id] ? 'edited' : 'custom'; areas[id] = a; }
  for (const [id, u] of Object.entries(BASE.upgrades)) { upgrades[id] = u; source[`upgrade:${id}`] = 'base'; }
  for (const [id, u] of Object.entries(save.extensions.upgrades)) { source[`upgrade:${id}`] = BASE.upgrades[id] ? 'edited' : 'custom'; upgrades[id] = { ...u, id }; }

  // Inline area definitions inside addArea effects.
  for (const u of Object.values(upgrades)) {
    for (const e of u.effects || []) {
      if (e.type === 'addArea' && e.area && typeof e.area === 'object' && e.area.id && !areas[e.area.id]) {
        areas[e.area.id] = { built: false, ...e.area };
        source[`area:${e.area.id}`] = source[`upgrade:${u.id}`];
      }
    }
  }

  const hostOf = u => (isFlexible(u) ? (save.state.upgrades[u.id] || {}).host || null : u.target);
  const built = Object.values(upgrades)
    .filter(u => statusOf(u.id) === 'built')
    .sort((a, b) => (save.state.upgrades[a.id].seq || 0) - (save.state.upgrades[b.id].seq || 0));

  const addedAreas = new Set();
  for (const u of built) for (const e of u.effects || []) {
    if (e.type === 'addArea' && e.area) addedAreas.add(typeof e.area === 'object' ? e.area.id : e.area);
  }
  const isBuilt = id => !!areas[id] && (areas[id].built !== false || addedAreas.has(id));

  // Layout: base order plus inserted levels. A level is a main area's position.
  const order = [];
  for (const entry of BASE.order) {
    if (typeof entry === 'string') order.push({ id: entry, underground: false });
    else if (entry && typeof entry === 'object') {
      const id = Object.keys(entry)[0];
      order.push({ id, underground: !!(entry[id] && entry[id].underground) });
    }
  }
  for (const ins of save.extensions.layout) {
    if (!ins || !ins.id || order.some(o => o.id === ins.id)) continue;
    const i = order.findIndex(o => o.id === ins.after);
    const item = { id: ins.id, underground: !!ins.underground };
    if (i < 0) order.push(item); else order.splice(i + 1, 0, item);
  }
  const levels = order.filter(o => areas[o.id]).map((o, i) => ({ ...o, n: i + 1, members: [o.id] }));
  const levelOf = {};
  for (const l of levels) levelOf[l.id] = l;
  const unplaced = [];
  for (const id of Object.keys(areas)) {
    if (levels.some(l => l.id === id)) continue;
    const beside = areas[id].beside;
    const lvl = beside && levels.find(l => l.id === beside);
    if (lvl) { lvl.members.push(id); levelOf[id] = lvl; } else unplaced.push(id);
  }

  // Stats.
  const stats = {};
  const addDef = (owner, key, raw) => {
    const s = normStat(raw);
    stats[`${owner}.${key}`] = { owner, key, label: s.label || key, base: s.value, value: s.value, sources: [] };
  };
  for (const [id, a] of Object.entries(areas)) for (const [k, v] of Object.entries(a.stats || {})) addDef(id, k, v);
  for (const u of Object.values(upgrades)) if (isFlexible(u)) for (const [k, v] of Object.entries(u.stats || {})) addDef(u.id, k, v);
  for (const u of built) for (const e of u.effects || []) {
    if (e.type === 'addStat' && e.area && e.id && !stats[`${e.area}.${e.id}`]) addDef(e.area, e.id, { label: e.label, value: e.value });
  }
  const resolveStat = (u, key) => {
    if (!key) return null;
    if (String(key).includes('.')) return key;
    if (isFlexible(u) && u.stats && key in u.stats) return `${u.id}.${key}`;
    return `${hostOf(u) || u.target}.${key}`;
  };
  // Order of application: replace (built last wins), then all add/subtract.
  for (const u of built) for (const e of u.effects || []) {
    if (e.type || !e.stat || (e.op && e.op !== 'replace')) continue;
    const s = stats[resolveStat(u, e.stat)];
    if (s) { s.value = e.value; s.sources.push(u.name); }
  }
  for (const u of built) for (const e of u.effects || []) {
    if (e.type || !e.stat || !(e.op === 'add' || e.op === 'subtract')) continue;
    const s = stats[resolveStat(u, e.stat)];
    if (s && isNumeric(s.value) && isNumeric(e.value)) {
      s.value = Number(s.value) + (e.op === 'add' ? 1 : -1) * Number(e.value);
      s.sources.push(u.name);
    }
  }
  for (const s of Object.values(stats)) s.changed = String(s.value) !== String(s.base);

  // Features per area, including those added or replaced by built upgrades.
  const features = {};
  for (const [id, a] of Object.entries(areas)) {
    features[id] = (a.features || []).map((f, index) => ({ f, owner: id, area: id, origin: { kind: 'area', id, index }, added: false }));
  }
  for (const u of built) for (const e of u.effects || []) {
    if (e.type === 'addFeature' && e.feature) {
      const target = e.area || hostOf(u);
      if (!features[target]) continue;
      const owner = isFlexible(u) && u.stats && Object.keys(u.stats).length ? u.id : target;
      features[target].push({ f: e.feature, owner, area: target, origin: { kind: 'upgrade', id: u.id }, added: true });
    }
    if (e.type === 'replaceFeature' && e.feature && features[e.area]) {
      const list = features[e.area];
      const item = { f: e.feature, owner: e.area, area: e.area, origin: { kind: 'upgrade', id: u.id }, added: true };
      const i = list.findIndex(x => x.f.id && x.f.id === e.featureId);
      if (i >= 0) list[i] = item; else list.push(item);
    }
  }

  // Where each upgrade is shown.
  const upgradesAt = {}, anywhere = [];
  for (const u of Object.values(upgrades)) {
    if (isFlexible(u)) {
      const host = hostOf(u);
      if (statusOf(u.id) === 'available' || !host || !areas[host]) anywhere.push(u);
      else (upgradesAt[host] = upgradesAt[host] || []).push(u);
    } else if (areas[u.target]) (upgradesAt[u.target] = upgradesAt[u.target] || []).push(u);
    else anywhere.push(u);
  }
  const byStatus = (a, b) => (STATUS_RANK[statusOf(a.id)] - STATUS_RANK[statusOf(b.id)]) || String(a.name).localeCompare(String(b.name));
  for (const list of Object.values(upgradesAt)) list.sort(byStatus);
  anywhere.sort(byStatus);

  M = { areas, upgrades, source, built, hostOf, isBuilt, levels, levelOf, unplaced, stats, features, upgradesAt, anywhere, resolveStat };
}

// Placeholders resolve against the feature's owner first, then its area. Unknown ones show a warning.
function fillText(text, owner, area) {
  const tokens = [];
  const withTokens = String(text || '').replace(/\{([A-Za-z0-9_.-]+)\}/g, (m, key) => {
    let full = key.includes('.') ? key : null;
    if (!full) full = M.stats[`${owner}.${key}`] ? `${owner}.${key}` : (M.stats[`${area}.${key}`] ? `${area}.${key}` : null);
    const s = full && M.stats[full];
    tokens.push(s
      ? `<span class="ph" title="${attr(s.label)}">${esc(s.value)}</span>`
      : `<span class="ph-unknown">{unknown: ${esc(key)}}</span>`);
    return `@@PH${tokens.length - 1}@@`;
  });
  return formatDescription(escapeHtml(withTokens)).replace(/@@PH(\d+)@@/g, (m, i) => tokens[Number(i)]);
}

function whenPhases(f) {
  if (!f.when) return [];
  return typeof f.when === 'string' ? [f.when] : Object.keys(f.when);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function render() {
  // Phase look: warm sunlight at dawn, darkness at dusk (village.css).
  document.body.classList.toggle('phase-dawn', save.state.phase === 'dawn');
  document.body.classList.toggle('phase-dusk', save.state.phase === 'dusk');
  renderSidebar();
  renderToolbar();
  renderStrip();
  renderChecklist();
  renderLevels();
  renderAnywhere();
  renderLog();
  setupSpy();
}

// Fixed-width icon box: text symbols (⚒ ⚙) and emoji (🔥) have different widths, so names would not line up.
const areaIcon = a => `<span class="area-icon">${esc(a.icon || (a.kind === 'dwelling' ? '🏠' : '📍'))}</span>`;
const hasProgress = id => (M.upgradesAt[id] || []).some(u => statusOf(u.id) === 'progress');

function renderSidebar() {
  const link = id => {
    const a = M.areas[id];
    return `<a class="lb-area${M.isBuilt(id) ? '' : ' faint'}" href="#area-${attr(id)}">${areaIcon(a)}<span class="lb-name">${esc(a.name)}</span>${hasProgress(id) ? '<span class="lb-dot" title="Upgrade in progress"></span>' : ''}</a>`;
  };
  let h = '<h2>Levels</h2>';
  let ground = false;
  for (const l of M.levels) {
    if (l.underground && !ground) { h += '<div class="lb-ground"><span>ground</span></div>'; ground = true; }
    h += `<a class="lb-level" href="#lvl-${l.n}"><span class="lb-num">${l.n}</span>Level ${l.n}</a>`;
    h += l.members.map(link).join('');
  }
  if (M.unplaced.length) {
    h += '<a class="lb-level" href="#unplaced"><span class="lb-num">?</span>Not placed</a>' + M.unplaced.map(link).join('');
  }
  h += '<button class="lb-insert" data-action="insert-level">+ Insert level…</button>';
  h += '<div class="lb-sep"></div>';
  h += '<a class="lb-level" href="#anywhere"><span class="lb-num">✦</span>Anywhere</a>';
  h += '<a class="lb-level" href="#log-section"><span class="lb-num">≡</span>Log</a>';
  $('level-bar').innerHTML = h;
}

// Toolbar: campaign and data management, plus Create. Not tied to the day cycle.
function renderToolbar() {
  const options = campaigns.list.map(n => `<option value="${attr(n)}"${n === campaigns.current ? ' selected' : ''}>${esc(n)}</option>`).join('')
    + '<option value="__new">+ New campaign…</option>';
  $('toolbar').innerHTML = `
    <div class="toolbar-group">
      <span class="toolbar-label">Campaign</span>
      <div class="campaign-box">
        <select id="campaign-select" aria-label="Campaign">${options}</select>
        <button class="icon-btn" data-action="rename-campaign" title="Rename campaign">✎</button>
        <button class="icon-btn" data-action="delete-campaign" title="Delete campaign">🗑</button>
      </div>
      <span class="toolbar-sep"></span>
      <span class="toolbar-label">Data</span>
      <button class="btn btn-sm" data-action="export" title="Download this campaign as a JSON file">⭳ Export</button>
      <button class="btn btn-sm" data-action="import" title="Load a campaign from a JSON file">⭱ Import</button>
      <button class="btn btn-sm" data-action="export-yaml" title="Download browser-made content as YAML for the repo">Extensions → YAML</button>
    </div>
    <button class="btn create-btn" data-action="create">＋ Create</button>`;
}

// Status strip: only the day cycle.
function renderStrip() {
  const st = save.state;
  const inProgress = Object.values(M.upgrades).filter(u => statusOf(u.id) === 'progress');
  $('status-strip').innerHTML = `
    <span class="phase-badge" title="${phaseLabel(st.phase)}">${st.phase === 'dawn' ? '☀' : '🌙'}</span>
    <button class="day-display day-btn" data-action="set-day" title="Set a specific day">Day ${st.day} <span class="phase">· ${phaseLabel(st.phase)}</span> <span class="day-edit">✎</span></button>
    <span class="strip-spacer"></span>
    <div class="strip-actions">
      <button class="btn btn-primary" data-action="advance">Advance → ${st.phase === 'dawn' ? 'Dusk' : 'Dawn'}</button>
      <button class="btn" data-action="undo"${st.snapshots.length ? '' : ' disabled'} title="Undo the last change to the day">Undo</button>
    </div>
    <div class="building-line">${inProgress.length
      ? `In progress: ${inProgress.map(u => `<b>${esc(u.name)}</b>`).join(' · ')}`
      : 'Nothing in progress.'}</div>`;
}

function checklistItems() {
  const phase = save.state.phase;
  const items = [];
  const ids = [...M.levels.flatMap(l => l.members), ...M.unplaced];
  for (const id of ids) {
    if (!M.isBuilt(id)) continue;
    for (const item of M.features[id] || []) {
      const f = item.f;
      let text = null;
      if (typeof f.when === 'string' && f.when === phase) text = f.description;
      else if (f.when && typeof f.when === 'object' && f.when[phase]) text = f.when[phase];
      if (text == null) continue;
      items.push({ key: `${id}::${f.id || f.name}`, area: id, feature: f.name });
    }
  }
  return items;
}

function renderChecklist() {
  const st = save.state;
  const items = checklistItems();
  $('checklist').innerHTML = `
    <div class="feature-header"><h3 class="checklist-title">${st.phase === 'dawn' ? '☀' : '🌙'} ${phaseLabel(st.phase)} checklist</h3><span class="feature-type passive">Day ${st.day}</span></div>
    ${items.length ? `<ul class="checklist">${items.map(i => `
      <li class="${st.checks[i.key] ? 'done' : ''}">
        <label><input type="checkbox" data-check="${attr(i.key)}"${st.checks[i.key] ? ' checked' : ''}>
        <span><b>${esc(i.feature)}</b></span></label>
        <a href="#area-${attr(i.area)}" class="check-link">${areaIcon(M.areas[i.area])}${esc(M.areas[i.area].name)} →</a>
      </li>`).join('')}</ul>`
      : '<p class="no-upgrades">Nothing to remind at this phase.</p>'}`;
}

function sourceTag(kind, id) {
  const s = M.source[`${kind}:${id}`];
  if (s === 'edited') return '<span class="tag edited">edited</span>';
  if (s === 'custom') return '<span class="tag custom">custom</span>';
  return '';
}

function featureBody(item) {
  const f = item.f;
  let h = '';
  if (f.when && typeof f.when === 'object') {
    h += Object.entries(f.when).map(([ph, txt]) =>
      `<div class="phase-line"><b>${phaseLabel(ph)}</b><div class="feature-text">${fillText(txt, item.owner, item.area)}</div></div>`).join('');
    if (f.description) h += `<div class="feature-text">${fillText(f.description, item.owner, item.area)}</div>`;
  } else {
    h += `<div class="feature-text">${fillText(f.description, item.owner, item.area)}</div>`;
  }
  if (f.link) h += `<a class="feature-link" href="${attr(f.link)}">→ Open ${esc(String(f.link).replace(/\.html$/, '').replace(/-/g, ' '))} page</a>`;
  return h;
}

const whenTags = f => whenPhases(f).map(p => `<span class="tag">${phaseLabel(p)}</span>`).join(' ');
const typeClass = t => String(t || 'passive').toLowerCase().replace(/[^a-z0-9]/g, '-');
const editFeatureBtn = item => `<button class="edit-btn" data-action="edit-feature" data-kind="${item.origin.kind}" data-id="${attr(item.origin.id)}" title="Edit">✎</button>`;

function statTable(rows) {
  if (!rows.length) return '';
  return `<table class="stat-table">${rows.map(s => `
    <tr class="${s.changed ? 'changed' : ''}"${s.sources.length ? ` title="${attr('Changed by: ' + s.sources.join(', '))}"` : ''}>
      <td class="l">${esc(s.label)}</td>
      <td class="v">${esc(s.value)}${s.changed ? `<span class="orig">Original value: ${esc(s.base)}</span>` : ''}</td>
    </tr>`).join('')}</table>`;
}

function renderArea(id) {
  const a = M.areas[id];
  const built = M.isBuilt(id);
  const dwelling = a.kind === 'dwelling';
  const feats = M.features[id] || [];
  let mainIdx = feats.findIndex(x => x.f.main);
  if (mainIdx < 0 && feats.length) mainIdx = 0;
  const main = mainIdx >= 0 ? feats[mainIdx] : null;
  const others = feats.filter((_, i) => i !== mainIdx);
  const hosted = (M.upgradesAt[id] || []).filter(u => isFlexible(u) && statusOf(u.id) === 'built').map(u => u.id);
  const stats = Object.values(M.stats).filter(s => s.owner === id || hosted.includes(s.owner));

  let left = `<div class="area-head"><h3>${areaIcon(a)} ${esc(a.name)}</h3>${sourceTag('area', id)}${built ? '' : '<span class="tag unbuilt">not built</span>'}<button class="edit-btn" data-action="edit-area" data-id="${attr(id)}" title="Edit">✎</button></div>`;
  if (dwelling) left += `<span class="dwell-tag">Living place · ${esc((a.owners || []).join(', ') || 'no owner')}</span>`;
  if (a.description) left += `<p class="area-desc">${esc(String(a.description).trim())}</p>`;
  left += '<div class="area-rules">';
  if (main) {
    left += `<div class="main-feature">
      <div class="mf-top"><span class="mf-badge">Main</span><span class="mf-name">${esc(main.f.name)}</span>${whenTags(main.f)}${main.added ? '<span class="added">from upgrade</span>' : ''}${editFeatureBtn(main)}</div>
      ${featureBody(main)}${statTable(stats)}</div>`;
  } else {
    left += statTable(stats);
  }
  if (others.length) {
    left += `<div class="other-features"><div class="of-title">Other features</div>${others.map(item => `
      <div class="feat"><div class="feat-top"><span class="feat-name">${esc(item.f.name)}</span><span class="feature-type ${typeClass(item.f.type)}">${esc(item.f.type || 'Passive')}</span>${whenTags(item.f)}${item.added ? '<span class="added">from upgrade</span>' : ''}${editFeatureBtn(item)}</div>
      ${featureBody(item)}</div>`).join('')}</div>`;
  }
  left += '</div>';
  if (dwelling && String(a.notes || '').trim()) {
    left += `<div class="notes-box"><span class="notes-label">Notes</span>${esc(String(a.notes).trim())}</div>`;
  }

  const ups = M.upgradesAt[id] || [];
  const right = `<div class="upgrades-col"><div class="up-title">Upgrades${ups.length ? ` <span class="muted">(${ups.length})</span>` : ''}</div><div class="upgrades-scroll">${ups.length ? ups.map(renderUpgrade).join('') : '<p class="no-upgrades">Nothing to build here yet.</p>'}</div></div>`;

  return `<section class="feature-card area-card${dwelling ? ' dwelling' : ''}${built ? '' : ' unbuilt'}" id="area-${attr(id)}">
    <div class="area-grid"><div>${left}</div>${right}</div></section>`;
}

function effectLines(u) {
  return (u.effects || []).map(e => {
    if (!e.type && e.stat) {
      const s = M.stats[M.resolveStat(u, e.stat)];
      const label = esc(s ? s.label : e.stat);
      const op = e.op || 'replace';
      if (op === 'replace') return `${label} ${s ? esc(s.base) + ' → ' : ''}<b>${esc(e.value)}</b>`;
      return `${label} <b>${op === 'add' ? '+' : '−'}${esc(e.value)}</b>`;
    }
    if (e.type === 'addFeature') return `Adds <b>${esc(e.feature && e.feature.name)}</b>`;
    if (e.type === 'replaceFeature') return `Replaces ${esc(e.featureId)} with <b>${esc(e.feature && e.feature.name)}</b>`;
    if (e.type === 'addArea') {
      const id = typeof e.area === 'object' ? e.area.id : e.area;
      return `Adds area <b>${esc(M.areas[id] ? M.areas[id].name : id)}</b>`;
    }
    if (e.type === 'addStat') return `Adds stat <b>${esc(e.label || e.id)}</b> (${esc(e.value)})`;
    return '';
  }).filter(Boolean).join('<br>');
}

function renderUpgrade(u) {
  const st = save.state.upgrades[u.id] || {};
  const status = statusOf(u.id);
  const chip = status === 'built' ? '<span class="chip built">Built</span>'
    : status === 'progress' ? '<span class="chip progress">In progress</span>'
    : `<span class="chip available">${u.target === 'any' ? 'Any area' : u.target === 'any-dwelling' ? 'Any living place' : 'Available'}</span>`;
  const effects = effectLines(u);
  let facts = '';
  if (effects) facts += `<dt>Effect</dt><dd class="delta">${effects}</dd>`;
  if (u.provider) facts += `<dt>By</dt><dd>${esc(u.provider)}</dd>`;
  if (u.requirement && status !== 'built') facts += `<dt>Needs</dt><dd>${esc(String(u.requirement).trim())}</dd>`;
  if (isFlexible(u) && st.host && M.areas[st.host]) facts += `<dt>Placed</dt><dd>${esc(M.areas[st.host].name)}</dd>`;
  if (status === 'built') facts += `<dt>Built</dt><dd>Day ${esc(st.builtDay)} · ${phaseLabel(st.builtPhase)}</dd>`;

  let actions = '';
  if (status === 'available') actions = `<button class="btn btn-primary btn-sm" data-action="start" data-id="${attr(u.id)}">${isFlexible(u) ? 'Place &amp; start building ▸' : 'Start building ▸'}</button>`;
  if (status === 'progress') actions = `<button class="btn btn-sm" data-action="cancel" data-id="${attr(u.id)}">◂ Available</button><button class="btn btn-primary btn-sm" data-action="build" data-id="${attr(u.id)}">Mark built ▸</button>`;
  if (status === 'built') actions = `<button class="btn btn-sm btn-quiet" data-action="unbuild" data-id="${attr(u.id)}">◂ In progress</button>`;

  return `<div class="upg is-${status}">
    <div class="upg-top"><span class="upg-name">${esc(u.name)} ${sourceTag('upgrade', u.id)}</span><span class="upg-right"><button class="edit-btn" data-action="edit-upgrade" data-id="${attr(u.id)}" title="Edit">✎</button>${chip}</span></div>
    ${u.description ? `<div class="upg-desc">${esc(String(u.description).trim())}</div>` : ''}
    ${facts ? `<dl class="upg-facts">${facts}</dl>` : ''}
    <div class="upg-actions">${actions}</div>
  </div>`;
}

function renderLevels() {
  let h = '';
  let ground = false;
  for (const l of M.levels) {
    if (l.underground && !ground) { h += '<div class="ground-divider">ground</div>'; ground = true; }
    h += `<div class="level-head" id="lvl-${l.n}"><span class="lb-num">${l.n}</span><h2>Level ${l.n}</h2></div>`;
    h += l.members.map(renderArea).join('');
  }
  if (M.unplaced.length) {
    h += '<div class="section-title" id="unplaced"><span>Not placed on the layout</span></div>' + M.unplaced.map(renderArea).join('');
  }
  $('levels').innerHTML = h || '<p class="no-upgrades">No village areas found.</p>';
}

function renderAnywhere() {
  const list = M.anywhere;
  $('anywhere').innerHTML = `<div class="section-title"><span>✦ Anywhere: flexible upgrades not yet placed</span></div>
    ${list.length ? `<section class="feature-card anywhere-grid">${list.map(renderUpgrade).join('')}</section>`
      : '<section class="feature-card"><p class="no-upgrades">No unplaced flexible upgrades.</p></section>'}`;
}

function renderLog() {
  const filter = $('log-filter');
  const days = [...new Set(save.state.log.map(l => l.day))].sort((a, b) => b - a);
  const current = filter.value;
  filter.innerHTML = '<option value="">All days</option>' + days.map(d => `<option value="${d}"${String(d) === current ? ' selected' : ''}>Day ${d}</option>`).join('');
  const entries = save.state.log.slice().reverse().filter(l => !filter.value || String(l.day) === filter.value);
  $('log').innerHTML = entries.length
    ? entries.map(l => `<li><span class="d">Day ${esc(l.day)} ${phaseLabel(l.phase)}</span>${esc(l.text)}</li>`).join('')
    : '<li class="muted">Nothing logged yet.</li>';
}

function setupSpy() {
  if (spy) spy.disconnect();
  const links = new Map([...document.querySelectorAll('.lb-area')].map(a => [a.getAttribute('href').slice(1), a]));
  spy = new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting && links.has(e.target.id)) {
      links.forEach(a => a.classList.remove('active'));
      links.get(e.target.id).classList.add('active');
    }
  }), { rootMargin: '-30% 0px -60% 0px' });
  document.querySelectorAll('.area-card[id]').forEach(el => spy.observe(el));
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

// Snapshot before every change to the day, so Undo can step back.
function snapshot() {
  const st = save.state;
  const snap = clone({ ...st, snapshots: [] });
  delete snap.snapshots;
  st.snapshots.push(snap);
  if (st.snapshots.length > MAX_SNAPSHOTS) st.snapshots.shift();
}

function advance() {
  const st = save.state;
  snapshot();
  if (st.phase === 'dawn') st.phase = 'dusk';
  else { st.phase = 'dawn'; st.day += 1; }
  st.checks = {};
  compute();
  const n = checklistItems().length;
  addLog(`Advanced to ${phaseLabel(st.phase)}. ${n} reminder${n === 1 ? '' : 's'}.`);
  commit();
}

function openSetDay() {
  const st = save.state;
  const dlg = $('host-dialog');
  dlg.innerHTML = `
    <div class="path-modal-header"><h3>Set day</h3><button class="modal-close" data-action="close-dialog">&times;</button></div>
    <div class="vz-row-grid">
      <label class="vz-field"><span>Day</span><input class="vz-input" id="set-day-number" type="number" min="1" step="1" value="${st.day}"></label>
      <label class="vz-field"><span>Phase</span><select class="vz-select" id="set-day-phase">
        <option value="dawn"${st.phase === 'dawn' ? ' selected' : ''}>☀ Dawn</option>
        <option value="dusk"${st.phase === 'dusk' ? ' selected' : ''}>🌙 Dusk</option></select></label>
    </div>
    <p class="vz-hint" style="margin-top:.6rem">Nothing else changes: no reminders are skipped or replayed. Undo steps back to the previous day.</p>
    <div class="modal-footer"><div class="footer-left"></div><div class="footer-right">
      <button class="btn" data-action="close-dialog">Cancel</button>
      <button class="btn btn-primary" data-action="confirm-set-day">Set day</button></div></div>`;
  dlg.showModal();
  $('set-day-number').select();
}

function setDay() {
  const day = Math.floor(Number($('set-day-number').value));
  const phase = $('set-day-phase').value === 'dusk' ? 'dusk' : 'dawn';
  if (!Number.isFinite(day) || day < 1) { alert('Please enter a day of 1 or more.'); return; }
  $('host-dialog').close();
  const st = save.state;
  if (day === st.day && phase === st.phase) return;
  snapshot();
  const from = `Day ${st.day} · ${phaseLabel(st.phase)}`;
  st.day = day;
  st.phase = phase;
  st.checks = {};
  addLog(`Day set by hand (was ${from}).`);
  commit();
}

function undo() {
  const st = save.state;
  const snap = st.snapshots.pop();
  if (!snap) return;
  save.state = Object.assign(snap, { snapshots: st.snapshots });
  commit();
}

function setStatus(id, status, extra = {}) {
  const u = M.upgrades[id];
  const st = save.state.upgrades[id] || {};
  const prev = statusOf(id);
  if (status === 'available') {
    save.state.upgrades[id] = isFlexible(u) ? { status } : { status };
    addLog(`Cancelled: ${u.name}`);
  } else if (status === 'progress') {
    save.state.upgrades[id] = { status, host: extra.host !== undefined ? extra.host : st.host };
    const where = isFlexible(u) && save.state.upgrades[id].host ? ` → placed at ${M.areas[save.state.upgrades[id].host].name}` : '';
    addLog(prev === 'built' ? `Moved back to in progress: ${u.name}` : `Started building: ${u.name}${where}`);
  } else if (status === 'built') {
    save.state.seq = (save.state.seq || 0) + 1;
    save.state.upgrades[id] = { ...st, status, seq: save.state.seq, builtDay: save.state.day, builtPhase: save.state.phase };
    addLog(`Marked built: ${u.name}`);
  }
  commit();
}

function startUpgrade(id) {
  const u = M.upgrades[id];
  if (!isFlexible(u)) { setStatus(id, 'progress'); return; }
  const wantDwelling = u.target === 'any-dwelling';
  const hosts = Object.keys(M.areas).filter(a => M.isBuilt(a) && (M.areas[a].kind === 'dwelling') === wantDwelling);
  if (!hosts.length) { alert(wantDwelling ? 'There is no built living place to place this upgrade in.' : 'There is no built area to place this upgrade in.'); return; }
  const dlg = $('host-dialog');
  dlg.innerHTML = `
    <div class="path-modal-header"><h3>Place ${esc(u.name)}</h3><button class="modal-close" data-action="close-dialog">&times;</button></div>
    <label class="vz-field"><span>${wantDwelling ? 'Living place' : 'Area'}</span>
      <select class="vz-select" id="host-select">${hosts.map(h => `<option value="${attr(h)}">${esc(M.areas[h].name)}</option>`).join('')}</select></label>
    <div class="modal-footer"><div class="footer-left"></div><div class="footer-right">
      <button class="btn" data-action="close-dialog">Cancel</button>
      <button class="btn btn-primary" data-action="confirm-host" data-id="${attr(id)}">Start building ▸</button></div></div>`;
  dlg.showModal();
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportSave() {
  save.lastExported = Date.now();
  persist();
  const data = {
    version: SAVE_VERSION,
    campaign: campaigns.current,
    exportedAt: new Date().toISOString(),
    extensions: save.extensions,
    state: { ...save.state, snapshots: [] },
  };
  download(`village-${slugify(campaigns.current)}-day${save.state.day}.json`, JSON.stringify(data, null, 2), 'application/json');
  if ($('reminder').open) $('reminder').close();
}

function importSave(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(reader.result); } catch (e) { alert('This file is not valid JSON.'); return; }
    if (!data || typeof data !== 'object' || !data.state) { alert('This file is not a village export.'); return; }
    const name = String(data.campaign || campaigns.current);
    const ex = data.extensions || {};
    const count = Object.keys(ex.areas || {}).length + Object.keys(ex.upgrades || {}).length;
    const exists = campaigns.list.includes(name);
    if (!confirm(`Import "${name}": Day ${data.state.day || 1}, ${count} extension${count === 1 ? '' : 's'}.${exists ? `\n\nThis replaces the saved data for "${name}" in this browser.` : ''}`)) return;
    if (!exists) campaigns.list.push(name);
    campaigns.current = name;
    save = normalizeSave({ extensions: ex, state: data.state, lastExported: Date.now() });
    commit();
  };
  reader.readAsText(file);
}

function exportExtensionsYaml() {
  const ex = save.extensions;
  const parts = ['# Village extensions made in the browser, in the same format as the files in village-in-the-mist/'];
  for (const [id, a] of Object.entries(ex.areas)) parts.push(`# --- ${id}-card.yaml ---\n${jsyaml.dump(a, { lineWidth: 120 })}`);
  const ups = Object.values(ex.upgrades);
  if (ups.length) parts.push(`# --- add to upgrades.yaml ---\n${jsyaml.dump({ upgrades: ups }, { lineWidth: 120 })}`);
  if (ex.layout.length) parts.push(`# --- layout changes (insert into layout.yaml) ---\n${jsyaml.dump({ inserts: ex.layout }, { lineWidth: 120 })}`);
  if (parts.length === 1) { alert('There are no browser-made extensions in this campaign yet.'); return; }
  download(`village-extensions-${slugify(campaigns.current)}.yaml`, parts.join('\n'), 'text/yaml');
}

function switchCampaign(name) {
  persist();
  campaigns.current = name;
  save = normalizeSave(lsRead(KEY_SAVE + name));
  commit();
  maybeRemind();
}

function newCampaign() {
  const name = (prompt('Name of the new campaign:') || '').trim();
  if (!name) { renderToolbar(); return; }
  if (campaigns.list.includes(name)) { alert('A campaign with this name already exists.'); renderToolbar(); return; }
  persist();
  campaigns.list.push(name);
  campaigns.current = name;
  save = emptySave();
  commit();
}

function renameCampaign() {
  const old = campaigns.current;
  const name = (prompt('New name for this campaign:', old) || '').trim();
  if (!name || name === old) return;
  if (campaigns.list.includes(name)) { alert('A campaign with this name already exists.'); return; }
  lsWrite(KEY_SAVE + name, save);
  lsRemove(KEY_SAVE + old);
  campaigns.list[campaigns.list.indexOf(old)] = name;
  campaigns.current = name;
  commit();
}

function deleteCampaign() {
  const name = campaigns.current;
  if (!confirm(`Delete the campaign "${name}" and all its village data from this browser? This can't be undone.`)) return;
  lsRemove(KEY_SAVE + name);
  campaigns.list = campaigns.list.filter(n => n !== name);
  if (!campaigns.list.length) campaigns.list = ['My Village'];
  campaigns.current = campaigns.list[0];
  save = normalizeSave(lsRead(KEY_SAVE + campaigns.current));
  commit();
}

function maybeRemind() {
  if (!storageOK || !save.state.log.length) return;
  const now = Date.now();
  if (save.snoozeUntil && now < save.snoozeUntil) return;
  if (save.lastExported && now - save.lastExported < REMIND_AFTER_MS) return;
  $('reminder-last').textContent = save.lastExported
    ? `Last export: ${Math.floor((now - save.lastExported) / 86400000)} days ago.`
    : 'This campaign has never been exported.';
  if (!$('reminder').open) $('reminder').showModal();
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case 'advance': advance(); break;
    case 'undo': undo(); break;
    case 'set-day': openSetDay(); break;
    case 'confirm-set-day': setDay(); break;
    case 'export': exportSave(); break;
    case 'import': $('import-file').click(); break;
    case 'export-yaml': exportExtensionsYaml(); break;
    case 'create': openWizard(null); break;
    case 'insert-level': openWizard('area', { insert: true }); break;
    case 'rename-campaign': renameCampaign(); break;
    case 'delete-campaign': deleteCampaign(); break;
    case 'snooze-reminder': save.snoozeUntil = Date.now() + SNOOZE_MS; persist(); $('reminder').close(); break;
    case 'start': startUpgrade(id); break;
    case 'confirm-host': { const host = $('host-select').value; $('host-dialog').close(); setStatus(id, 'progress', { host }); break; }
    case 'cancel': setStatus(id, 'available'); break;
    case 'build': setStatus(id, 'built'); break;
    case 'unbuild': setStatus(id, 'progress'); break;
    case 'close-dialog': el.closest('dialog').close(); break;
    case 'edit-area': openWizard(M.areas[id].kind === 'dwelling' ? 'dwelling' : 'area', { edit: id }); break;
    case 'edit-upgrade': openWizard('upgrade', { edit: id }); break;
    case 'edit-feature':
      if (el.dataset.kind === 'upgrade') openWizard('upgrade', { edit: id, step: 'Effects' });
      else openWizard(M.areas[id].kind === 'dwelling' ? 'dwelling' : 'area', { edit: id, step: 'Features' });
      break;
    default: wizardAction(el); break;
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'campaign-select') { if (t.value === '__new') newCampaign(); else switchCampaign(t.value); return; }
  if (t.dataset.check) {
    if (t.checked) save.state.checks[t.dataset.check] = true; else delete save.state.checks[t.dataset.check];
    persist();
    t.closest('li').classList.toggle('done', t.checked);
    return;
  }
  if (t.id === 'log-filter') { renderLog(); return; }
  if (t.id === 'import-file') { if (t.files[0]) importSave(t.files[0]); t.value = ''; return; }
  if (t.closest('#wizard') && t.dataset.rerender !== undefined) { collectWizard(); renderWizard(); }
});

// ---------------------------------------------------------------------------
// Wizard: create and edit areas, living places and upgrades.
// Catalog entries are saved as edited copies in the extensions; the repo is never changed.
// ---------------------------------------------------------------------------

let WZ = null;
const FEATURE_TYPES = ['Passive', 'Action', 'Reaction'];

const fieldHtml = (label, input, hint) => `<label class="vz-field"><span>${esc(label)}</span>${input}</label>${hint ? `<p class="vz-hint">${esc(hint)}</p>` : ''}`;
const inputHtml = (f, v, extra = '') => `<input class="vz-input" data-f="${f}" value="${attr(v ?? '')}" ${extra}>`;
const textHtml = (f, v) => `<textarea class="vz-textarea" data-f="${f}">${esc(v ?? '')}</textarea>`;
const selectHtml = (f, options, v, extra = '') => `<select class="vz-select" data-f="${f}" ${extra}>${options.map(([val, label]) => `<option value="${attr(val)}"${String(val) === String(v ?? '') ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
const rInput = (r, v, extra = '') => `<input class="vz-input" data-r="${r}" value="${attr(v ?? '')}" ${extra}>`;
const rText = (r, v) => `<textarea class="vz-textarea" data-r="${r}">${esc(v ?? '')}</textarea>`;
const rSelect = (r, options, v, extra = '') => `<select class="vz-select" data-r="${r}" ${extra}>${options.map(([val, label]) => `<option value="${attr(val)}"${String(val) === String(v ?? '') ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;

function featureToModel(f, p = '') {
  const m = { [p + 'name']: f.name || '', [p + 'type']: f.type || 'Passive', [p + 'whenMode']: 'none', [p + 'description']: f.description || '', [p + 'dawn']: '', [p + 'dusk']: '' };
  if (typeof f.when === 'string') m[p + 'whenMode'] = f.when;
  else if (f.when && typeof f.when === 'object') {
    const keys = Object.keys(f.when);
    if (keys.length === 1) { m[p + 'whenMode'] = keys[0]; m[p + 'description'] = f.when[keys[0]]; }
    else { m[p + 'whenMode'] = 'both'; m[p + 'dawn'] = f.when.dawn || ''; m[p + 'dusk'] = f.when.dusk || ''; }
  }
  if (!p) { m.id = f.id || ''; m.main = !!f.main; m.link = f.link || ''; }
  return m;
}
function featureFromModel(m, p = '') {
  const f = {};
  if (!p && m.id) f.id = m.id;
  f.name = (m[p + 'name'] || '').trim() || 'Unnamed feature';
  if (!p && m.main) f.main = true;
  f.type = m[p + 'type'] || 'Passive';
  const mode = m[p + 'whenMode'] || 'none';
  if (mode === 'both') f.when = { dawn: m[p + 'dawn'] || '', dusk: m[p + 'dusk'] || '' };
  else { if (mode !== 'none') f.when = mode; f.description = m[p + 'description'] || ''; }
  if (!p && m.link) f.link = m.link;
  return f;
}
const statsToRows = stats => Object.entries(stats || {}).map(([key, v]) => { const s = normStat(v); return { key, label: s.label || '', value: s.value ?? '' }; });
function rowsToStats(rows) {
  const out = {};
  for (const r of rows || []) {
    const key = String(r.key || '').trim();
    if (!key) continue;
    const value = isNumeric(String(r.value)) ? Number(r.value) : r.value;
    out[key] = r.label ? { label: r.label, value } : value;
  }
  return out;
}
function effectToModel(e, u) {
  if (!e.type) {
    const own = isFlexible(u) && u.stats && e.stat in u.stats;
    return { kind: 'stat', stat: own ? e.stat : (M.resolveStat(u, e.stat) || ''), op: e.op || 'replace', value: e.value ?? '' };
  }
  if (e.type === 'addStat') return { kind: 'addStat', area: e.area || '', addId: e.id || '', addLabel: e.label || '', addValue: e.value ?? '' };
  if (e.type === 'addArea') return { kind: 'addArea', area: typeof e.area === 'object' ? e.area.id : (e.area || '') };
  if (e.type === 'addFeature') return { kind: 'addFeature', area: e.area || '', ...featureToModel(e.feature || {}, 'f_') };
  if (e.type === 'replaceFeature') return { kind: 'replaceFeature', area: e.area || '', featureId: e.featureId || '', ...featureToModel(e.feature || {}, 'f_') };
  return { kind: 'stat', stat: '', op: 'replace', value: '' };
}
function effectFromModel(m) {
  const num = v => (isNumeric(String(v)) ? Number(v) : v);
  if (m.kind === 'stat') {
    if (!m.stat) return null;
    const e = { stat: m.stat };
    if (m.op && m.op !== 'replace') e.op = m.op;
    e.value = num(m.value);
    return e;
  }
  if (m.kind === 'addStat') return m.area && m.addId ? { type: 'addStat', area: m.area, id: m.addId.trim(), label: m.addLabel || m.addId, value: num(m.addValue) } : null;
  if (m.kind === 'addArea') return m.area ? { type: 'addArea', area: m.area } : null;
  if (m.kind === 'addFeature') { const e = { type: 'addFeature' }; if (m.area) e.area = m.area; e.feature = featureFromModel(m, 'f_'); return e; }
  if (m.kind === 'replaceFeature') return m.area && m.featureId ? { type: 'replaceFeature', area: m.area, featureId: m.featureId, feature: featureFromModel(m, 'f_') } : null;
  return null;
}

function stepsFor() {
  if (!WZ.type) return ['What'];
  if (WZ.type === 'upgrade') return ['Basics', 'Target', ...(isFlexible(WZ.draft) ? ['Own stats'] : []), 'Effects', 'Review'];
  if (WZ.type === 'dwelling') return ['Basics', 'Building', 'Stats', 'Features', 'Notes', 'Review'];
  return ['Basics', 'Stats', 'Features', 'Review'];
}

function initDraft() {
  const firstMain = M.levels.length ? M.levels[0].id : '';
  const lastMain = M.levels.length ? M.levels[M.levels.length - 1].id : '';
  if (WZ.type === 'upgrade') {
    const u = WZ.origId ? clone(M.upgrades[WZ.origId]) : { name: '', description: '', provider: '', requirement: '', target: firstMain, stats: {}, effects: [] };
    WZ.draft = { ...u, _stats: statsToRows(u.stats), _effects: (u.effects || []).map(e => effectToModel(e, u)) };
  } else {
    const isDwelling = WZ.type === 'dwelling';
    const a = WZ.origId ? clone(M.areas[WZ.origId]) : (isDwelling
      ? { name: '', kind: 'dwelling', owners: [], icon: '🏠', beside: firstMain, description: '', stats: { stash: { label: 'Stash', value: 2 } }, features: [], notes: '' }
      : { name: '', icon: '📍', description: '', stats: {}, features: [] });
    WZ.draft = {
      ...a,
      _owners: (a.owners || []).join(', '),
      _stats: statsToRows(a.stats),
      _features: (a.features || []).map(f => featureToModel(f)),
      _place: { mode: WZ.insert || !isDwelling ? 'insert' : 'beside', ref: WZ.insert ? lastMain : (a.beside || lastMain), underground: false },
      _build: { built: 'yes', provider: '', requirement: '' },
    };
    if (!WZ.origId && !isDwelling && !WZ.insert) WZ.draft._place.mode = 'beside';
  }
}

function openWizard(type, opts = {}) {
  WZ = { type, origId: opts.edit || null, insert: !!opts.insert, step: 0, draft: null, error: '' };
  if (type) initDraft();
  if (opts.step) { const i = stepsFor().indexOf(opts.step); if (i >= 0) WZ.step = i; }
  renderWizard();
  if (!$('wizard').open) $('wizard').showModal();
}

function areaOptions(filter = () => true, withBlank) {
  const opts = Object.keys(M.areas).filter(filter).map(id => [id, `${M.areas[id].name}${M.areas[id].kind === 'dwelling' ? ' (living place)' : ''}`]);
  return withBlank ? [['', withBlank], ...opts] : opts;
}
const levelOptions = () => M.levels.map(l => [l.id, `Level ${l.n} · ${M.areas[l.id].name}`]);

function featureFieldsHtml(m, p) {
  const mode = m[p + 'whenMode'] || 'none';
  return `<div class="vz-row-grid">
      <label class="vz-field"><span>Name</span>${rInput(p + 'name', m[p + 'name'])}</label>
      <label class="vz-field"><span>Type</span>${rSelect(p + 'type', FEATURE_TYPES.map(t => [t, t]), m[p + 'type'])}</label>
      <label class="vz-field"><span>Reminder</span>${rSelect(p + 'whenMode', [['none', 'No reminder'], ['dawn', 'At Dawn'], ['dusk', 'At Dusk'], ['both', 'Dawn and Dusk']], mode, 'data-rerender')}</label>
    </div>
    ${mode === 'both'
      ? `<label class="vz-field"><span>Dawn text</span>${rText(p + 'dawn', m[p + 'dawn'])}</label><label class="vz-field"><span>Dusk text</span>${rText(p + 'dusk', m[p + 'dusk'])}</label>`
      : `<label class="vz-field"><span>Description</span>${rText(p + 'description', m[p + 'description'])}</label>`}`;
}

function listHtml(list, rows, rowFn, addLabel) {
  return `<div data-list-body="${list}">${rows.map((r, i) => `
    <div class="vz-row" data-i="${i}">
      <div class="vz-row-head"><span>#${i + 1}</span><button class="btn btn-sm btn-quiet" data-action="wz-remove-row" data-list="${list}" data-i="${i}">Remove</button></div>
      ${rowFn(r, i)}
    </div>`).join('')}</div>
    <button class="btn btn-sm" data-action="wz-add-row" data-list="${list}">${esc(addLabel)}</button>`;
}

const statRow = r => `<div class="vz-row-grid">
    <label class="vz-field"><span>Key</span>${rInput('key', r.key, 'placeholder="e.g. forge-tier"')}</label>
    <label class="vz-field"><span>Label</span>${rInput('label', r.label, 'placeholder="e.g. Forge tier"')}</label>
    <label class="vz-field"><span>Value</span>${rInput('value', r.value)}</label></div>`;

function statChoices() {
  const d = WZ.draft;
  const own = isFlexible(d) ? d._stats.filter(r => r.key).map(r => [r.key, `This upgrade · ${r.label || r.key} (${r.value})`, r.value]) : [];
  const owners = id => (M.areas[id] ? M.areas[id].name : (M.upgrades[id] ? M.upgrades[id].name : id));
  const known = Object.entries(M.stats).filter(([, s]) => s.owner !== WZ.origId).map(([full, s]) => [full, `${owners(s.owner)} · ${s.label} (${s.value})`, s.base]);
  return [...own, ...known];
}

function effectRow(r) {
  const kinds = [['stat', 'Change a stat'], ['addStat', 'Add a stat'], ['addFeature', 'Add a feature'], ['replaceFeature', 'Replace a feature'], ['addArea', 'Add an area']];
  let body = '';
  if (r.kind === 'stat') {
    const choices = statChoices();
    const chosen = choices.find(c => c[0] === r.stat);
    const numeric = chosen ? isNumeric(String(chosen[2])) : false;
    const ops = numeric ? [['replace', 'Replace with'], ['add', 'Add'], ['subtract', 'Subtract']] : [['replace', 'Replace with']];
    body = `<div class="vz-row-grid">
      <label class="vz-field"><span>Stat</span>${rSelect('stat', [['', 'Choose a stat…'], ...choices.map(c => [c[0], c[1]])], r.stat, 'data-rerender')}</label>
      <label class="vz-field"><span>Operation</span>${rSelect('op', ops, numeric ? r.op : 'replace')}</label>
      <label class="vz-field"><span>Value</span>${rInput('value', r.value)}</label></div>`;
  } else if (r.kind === 'addStat') {
    body = `<div class="vz-row-grid">
      <label class="vz-field"><span>On area</span>${rSelect('area', areaOptions(() => true, 'Choose…'), r.area)}</label>
      <label class="vz-field"><span>Key</span>${rInput('addId', r.addId)}</label>
      <label class="vz-field"><span>Label</span>${rInput('addLabel', r.addLabel)}</label>
      <label class="vz-field"><span>Value</span>${rInput('addValue', r.addValue)}</label></div>`;
  } else if (r.kind === 'addArea') {
    body = `<label class="vz-field"><span>Area that appears when this is built</span>${rSelect('area', areaOptions(id => M.areas[id].built === false, 'Choose an unbuilt area…'), r.area)}</label>`;
  } else if (r.kind === 'addFeature') {
    body = `<label class="vz-field"><span>On area</span>${rSelect('area', areaOptions(() => true, isFlexible(WZ.draft) ? 'The host it is placed in' : 'The target area'), r.area)}</label>${featureFieldsHtml(r, 'f_')}`;
  } else if (r.kind === 'replaceFeature') {
    const featureIds = r.area && M.areas[r.area] ? (M.areas[r.area].features || []).filter(f => f.id).map(f => [f.id, f.name]) : [];
    body = `<div class="vz-row-grid">
      <label class="vz-field"><span>Area</span>${rSelect('area', areaOptions(() => true, 'Choose…'), r.area, 'data-rerender')}</label>
      <label class="vz-field"><span>Feature to replace</span>${rSelect('featureId', [['', featureIds.length ? 'Choose…' : 'No features with an id'], ...featureIds], r.featureId)}</label></div>
      ${featureFieldsHtml(r, 'f_')}`;
  }
  return `<label class="vz-field"><span>Effect</span>${rSelect('kind', kinds, r.kind, 'data-rerender')}</label>${body}`;
}

function featureRow(r, i) {
  return `<div class="radio-line"><label><input type="radio" name="wz-main" data-r="main"${r.main ? ' checked' : ''}> Main feature</label></div>${featureFieldsHtml(r, '')}`;
}

function wizardBody(step) {
  const d = WZ.draft;
  if (step === 'What') {
    return `<div class="choice-grid">
      <button class="choice" data-action="wz-type" data-type="upgrade"><div class="ic">🔧</div><b>Upgrade</b><small>Something to build for an area or a living place</small></button>
      <button class="choice" data-action="wz-type" data-type="dwelling"><div class="ic">🏠</div><b>Living place</b><small>A home for one or more players</small></button>
      <button class="choice" data-action="wz-type" data-type="area"><div class="ic">🏛</div><b>Area</b><small>A new place in the village</small></button></div>`;
  }
  if (WZ.type === 'upgrade') {
    if (step === 'Basics') return fieldHtml('Name', inputHtml('name', d.name)) + fieldHtml('Description', textHtml('description', d.description)) + fieldHtml('Provider', inputHtml('provider', d.provider)) + fieldHtml('Requirement', textHtml('requirement', d.requirement), 'Materials, a quest or an unlock. A reminder only, not checked.');
    if (step === 'Target') {
      const opts = [['any', 'Flexible: any area'], ['any-dwelling', 'Flexible: any living place'], ...areaOptions()];
      return fieldHtml('Shown on', selectHtml('target', opts, d.target, 'data-rerender'), 'A flexible upgrade is placed when building starts and owns its own stats.');
    }
    if (step === 'Own stats') return '<p class="vz-hint" style="margin:0 0 .65rem">Stats this upgrade brings with it. Its features can use them as {key}.</p>' + listHtml('stats', d._stats, statRow, '+ Add stat');
    if (step === 'Effects') return listHtml('effects', d._effects, effectRow, '+ Add effect');
  }
  if (WZ.type === 'area' || WZ.type === 'dwelling') {
    const isDwelling = WZ.type === 'dwelling';
    const isMain = WZ.origId && M.levels.some(l => l.id === WZ.origId);
    if (step === 'Basics') {
      let h = '';
      if (isDwelling) h += fieldHtml('Owners', inputHtml('_owners', d._owners, 'placeholder="Comma-separated PC names"'));
      h += fieldHtml('Name', inputHtml('name', d.name)) + fieldHtml('Icon', inputHtml('icon', d.icon, 'maxlength="4"'));
      if (isDwelling) h += fieldHtml('Beside', selectHtml('beside', levelOptions(), d.beside), 'The living place is shown on this area\'s level.');
      else if (isMain) h += '<p class="vz-hint" style="margin:0 0 .65rem">This area\'s level comes from layout.yaml.</p>';
      else if (WZ.origId) h += fieldHtml('Beside', selectHtml('beside', levelOptions(), d.beside));
      else {
        h += `<div class="radio-line">
          <label><input type="radio" name="wz-place" data-f="_place.mode" value="insert"${d._place.mode === 'insert' ? ' checked' : ''} data-rerender> New level after…</label>
          <label><input type="radio" name="wz-place" data-f="_place.mode" value="beside"${d._place.mode === 'beside' ? ' checked' : ''} data-rerender> Beside an area</label></div>`;
        h += fieldHtml(d._place.mode === 'insert' ? 'Insert after' : 'Beside', selectHtml('_place.ref', levelOptions(), d._place.ref));
        if (d._place.mode === 'insert') h += `<div class="radio-line"><label><input type="checkbox" data-f="_place.underground"${d._place.underground ? ' checked' : ''}> Underground level</label></div>`;
      }
      return h + fieldHtml('Description', textHtml('description', d.description), 'Never name a level or a position on the hill; placement comes from the layout.');
    }
    if (step === 'Building') {
      if (WZ.origId) return `<p class="vz-hint" style="margin:0">${M.isBuilt(WZ.origId) ? 'This living place is built.' : 'This living place is built through its build upgrade.'}</p>`;
      return `<div class="radio-line">
          <label><input type="radio" name="wz-built" data-f="_build.built" value="yes"${d._build.built === 'yes' ? ' checked' : ''} data-rerender> Already built</label>
          <label><input type="radio" name="wz-built" data-f="_build.built" value="no"${d._build.built === 'no' ? ' checked' : ''} data-rerender> Needs to be built</label></div>`
        + (d._build.built === 'no' ? fieldHtml('Provider', inputHtml('_build.provider', d._build.provider)) + fieldHtml('Requirement', textHtml('_build.requirement', d._build.requirement)) : '');
    }
    if (step === 'Stats') return '<p class="vz-hint" style="margin:0 0 .65rem">Features use stats as {key}. Upgrades change them.</p>' + listHtml('stats', d._stats, statRow, '+ Add stat');
    if (step === 'Features') return listHtml('features', d._features, featureRow, '+ Add feature');
    if (step === 'Notes') return fieldHtml('Notes', textHtml('notes', d.notes), 'What is stored here, who visits. Only editable here.');
  }
  if (step === 'Review') {
    const built = buildFromDraft();
    return `<p class="vz-hint" style="margin:0 0 .5rem">${WZ.origId && M.source[`${WZ.type === 'upgrade' ? 'upgrade' : 'area'}:${WZ.origId}`] === 'base' ? 'Saving stores an edited copy in this campaign. The repo file is not changed.' : 'This is saved in this campaign.'}</p>
      <div class="vz-review">${esc(jsyaml.dump(built.obj, { lineWidth: 100 }))}${built.extraUpgrade ? '\n# build upgrade\n' + esc(jsyaml.dump(built.extraUpgrade, { lineWidth: 100 })) : ''}</div>`;
  }
  return '';
}

function renderWizard() {
  const steps = stepsFor();
  WZ.step = Math.min(WZ.step, steps.length - 1);
  const step = steps[WZ.step];
  const titles = { upgrade: 'upgrade', dwelling: 'living place', area: 'area' };
  const title = WZ.type ? `${WZ.origId ? 'Edit' : 'Create'} ${titles[WZ.type]}` : 'Create';
  const kind = WZ.type === 'upgrade' ? 'upgrade' : 'area';
  const src = WZ.origId ? M.source[`${kind}:${WZ.origId}`] : null;
  const last = WZ.step === steps.length - 1;
  $('wizard').innerHTML = `
    <div class="path-modal-header"><h3>${esc(title)}</h3><button class="modal-close" data-action="close-dialog">&times;</button></div>
    <div class="steps">${steps.map((s, i) => `<span class="${i === WZ.step ? 'on' : ''}">${i + 1} · ${esc(s)}</span>`).join('')}</div>
    <div>${wizardBody(step)}</div>
    ${WZ.error ? `<p class="vz-error">${esc(WZ.error)}</p>` : ''}
    <div class="modal-footer">
      <div class="footer-left">
        ${src === 'custom' ? '<button class="btn btn-sm" data-action="wz-delete">Delete</button>' : ''}
        ${src === 'edited' ? '<button class="btn btn-sm" data-action="wz-revert">Revert to original</button>' : ''}
      </div>
      <div class="footer-right">
        ${WZ.step > 0 || (WZ.type && !WZ.origId) ? '<button class="btn" data-action="wz-back">Back</button>' : ''}
        ${WZ.type ? (last ? '<button class="btn btn-primary" data-action="wz-save">Save</button>' : '<button class="btn btn-primary" data-action="wz-next">Next</button>') : ''}
      </div>
    </div>`;
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }
  o[keys[keys.length - 1]] = value;
}

function collectWizard() {
  const d = WZ && WZ.draft;
  if (!d) return;
  const dlg = $('wizard');
  dlg.querySelectorAll('[data-f]').forEach(el => {
    if (el.type === 'radio') { if (el.checked) setPath(d, el.dataset.f, el.value); return; }
    setPath(d, el.dataset.f, el.type === 'checkbox' ? el.checked : el.value);
  });
  for (const list of ['stats', 'features', 'effects']) {
    const body = dlg.querySelector(`[data-list-body="${list}"]`);
    if (!body) continue;
    const key = `_${list}`;
    d[key] = [...body.children].filter(r => r.classList.contains('vz-row')).map(row => {
      const o = { ...(d[key][Number(row.dataset.i)] || {}) };
      row.querySelectorAll('[data-r]').forEach(el => { o[el.dataset.r] = el.type === 'radio' || el.type === 'checkbox' ? el.checked : el.value; });
      return o;
    });
  }
}

function validateStep() {
  const step = stepsFor()[WZ.step];
  const d = WZ.draft;
  if (step === 'Basics' && !String(d.name || '').trim()) return 'Please enter a name.';
  if (step === 'Target' && !d.target) return 'Please choose where the upgrade is shown.';
  return '';
}

const prune = obj => {
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('_') || v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) delete obj[k];
  }
  return obj;
};

function buildFromDraft() {
  const d = WZ.draft;
  if (WZ.type === 'upgrade') {
    const id = WZ.origId || uniqueId(slugify(d.name), x => !!M.upgrades[x]);
    const obj = prune({
      id, name: d.name.trim(), description: d.description, target: d.target, provider: d.provider, requirement: d.requirement,
      stats: isFlexible(d) ? rowsToStats(d._stats) : {},
      effects: d._effects.map(effectFromModel).filter(Boolean),
    });
    return { kind: 'upgrade', id, obj };
  }
  const isDwelling = WZ.type === 'dwelling';
  const id = WZ.origId || uniqueId(slugify(d.name), x => !!M.areas[x]);
  const mainCount = d._features.filter(f => f.main).length;
  const obj = {
    name: d.name.trim(),
    ...(isDwelling ? { kind: 'dwelling', owners: String(d._owners || '').split(',').map(s => s.trim()).filter(Boolean) } : {}),
    icon: d.icon,
    ...(d.beside && (isDwelling || WZ.origId) ? { beside: d.beside } : {}),
    ...(!WZ.origId && !isDwelling && d._place.mode === 'beside' ? { beside: d._place.ref } : {}),
    ...(d.built === false ? { built: false } : {}),
    description: d.description,
    stats: rowsToStats(d._stats),
    features: d._features.map((f, i) => featureFromModel({ ...f, main: mainCount ? f.main : false })),
    ...(isDwelling ? { notes: d.notes } : {}),
  };
  let extraUpgrade = null;
  if (isDwelling && !WZ.origId && d._build.built === 'no') {
    obj.built = false;
    extraUpgrade = prune({
      id: uniqueId(`${id}-build`, x => !!M.upgrades[x]),
      name: `Build: ${obj.name}`,
      description: `${obj.name} is built.`,
      target: id, provider: d._build.provider, requirement: d._build.requirement,
      effects: [{ type: 'addArea', area: id }],
    });
  }
  const layoutInsert = !WZ.origId && !isDwelling && d._place.mode === 'insert'
    ? { id, after: d._place.ref, ...(d._place.underground ? { underground: true } : {}) } : null;
  return { kind: 'area', id, obj: prune(obj), extraUpgrade, layoutInsert };
}

function saveWizard() {
  const b = buildFromDraft();
  const ex = save.extensions;
  if (b.kind === 'upgrade') {
    ex.upgrades[b.id] = b.obj;
    addLog(`${WZ.origId ? 'Edited' : 'Created'} upgrade: ${b.obj.name}`);
  } else {
    ex.areas[b.id] = b.obj;
    if (b.layoutInsert) ex.layout.push(b.layoutInsert);
    if (b.extraUpgrade) ex.upgrades[b.extraUpgrade.id] = b.extraUpgrade;
    addLog(`${WZ.origId ? 'Edited' : 'Created'} ${WZ.type === 'dwelling' ? 'living place' : 'area'}: ${b.obj.name}`);
  }
  $('wizard').close();
  commit();
}

function deleteFromWizard() {
  const ex = save.extensions;
  const id = WZ.origId;
  if (WZ.type === 'upgrade') {
    if (!confirm(`Delete the upgrade "${M.upgrades[id].name}"?`)) return;
    delete ex.upgrades[id];
    delete save.state.upgrades[id];
    addLog(`Deleted upgrade: ${M.upgrades[id].name}`);
  } else {
    if (!confirm(`Delete "${M.areas[id].name}" and the browser-made upgrades that target it?`)) return;
    delete ex.areas[id];
    ex.layout = ex.layout.filter(l => l.id !== id);
    for (const [uid, u] of Object.entries(ex.upgrades)) if (u.target === id && !BASE.upgrades[uid]) { delete ex.upgrades[uid]; delete save.state.upgrades[uid]; }
    addLog(`Deleted: ${M.areas[id].name}`);
  }
  $('wizard').close();
  commit();
}

function revertFromWizard() {
  const id = WZ.origId;
  if (!confirm('Revert to the original from the repo? Your changes to this entry are discarded.')) return;
  if (WZ.type === 'upgrade') delete save.extensions.upgrades[id]; else delete save.extensions.areas[id];
  addLog(`Reverted to original: ${WZ.type === 'upgrade' ? M.upgrades[id].name : M.areas[id].name}`);
  $('wizard').close();
  commit();
}

function wizardAction(el) {
  if (!WZ) return;
  switch (el.dataset.action) {
    case 'wz-type': WZ.type = el.dataset.type; WZ.step = 0; initDraft(); renderWizard(); break;
    case 'wz-next': collectWizard(); WZ.error = validateStep(); if (!WZ.error) WZ.step += 1; renderWizard(); break;
    case 'wz-back':
      collectWizard(); WZ.error = '';
      if (WZ.step > 0) WZ.step -= 1; else if (!WZ.origId) { WZ.type = null; WZ.draft = null; }
      renderWizard();
      break;
    case 'wz-save': collectWizard(); saveWizard(); break;
    case 'wz-delete': deleteFromWizard(); break;
    case 'wz-revert': revertFromWizard(); break;
    case 'wz-add-row': {
      collectWizard();
      const list = el.dataset.list;
      const blank = list === 'stats' ? { key: '', label: '', value: '' }
        : list === 'features' ? featureToModel({ name: '', type: 'Passive', main: WZ.draft._features.length === 0 })
        : { kind: 'stat', stat: '', op: 'replace', value: '' };
      WZ.draft[`_${list}`].push(blank);
      renderWizard();
      break;
    }
    case 'wz-remove-row': collectWizard(); WZ.draft[`_${el.dataset.list}`].splice(Number(el.dataset.i), 1); renderWizard(); break;
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

(async function init() {
  loadCampaigns();
  await loadBase();
  compute();
  render();
  maybeRemind();
})();
