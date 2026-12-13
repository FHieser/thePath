// utils.js — Shared utilities for The Path webapp
// Load this before any page-specific script on every page that uses these helpers.

// ---------------------------------------------------------------------------
// Adversary folder registry — single source of truth for folder keys, display
// names, and base paths. Add a new folder here to expose it everywhere.
// ---------------------------------------------------------------------------
const ADVERSARY_FOLDERS = [
  { key: 'antagonists',    name: 'Antagonists',          path: '../the-path-campaign/adversaries/antagonists/' },
  { key: 'beasts',         name: 'Beasts',               path: '../the-path-campaign/adversaries/beasts/' },
  { key: 'ironteeth',      name: 'Ironteeth',            path: '../the-path-campaign/adversaries/beasts/ironteeth/' },
  { key: 'mist',           name: 'Mist Creatures',       path: '../the-path-campaign/adversaries/mist/' },
  { key: 'spider-queen',   name: "Spider Queen's Brood", path: '../the-path-campaign/adversaries/spider-queen/' },
  { key: 'crystal-plague', name: 'Crystal-Plague',       path: '../the-path-campaign/adversaries/crystal-plague/' },
  { key: 'siege',          name: 'Siege',                path: '../the-path-campaign/adversaries/siege/' },
  { key: 'village-siege',  name: 'Village Siege',        path: '../the-path-campaign/mechanics/village-siege/adversaries/' },
  { key: 'the-croak',     name: 'The Croak',            path: '../the-path-campaign/adversaries/the-croak/' },
  { key: 'fire-born',      name: 'Fire Born',            path: '../the-path-campaign/adversaries/fire-born/' },
];

// Location folder registry — surface, underground, starfall city, village.
const LOCATION_FOLDERS = [
  { path: '../the-path-campaign/locations/path-locations/surface-locations/',    type: 'surface' },
  { path: '../the-path-campaign/locations/path-locations/underground-locations/', type: 'underground' },
  { path: '../the-path-campaign/locations/path-locations/starfall-city/',         type: 'starfall-city' },
  { path: '../the-path-campaign/locations/path-locations/special-locations/',     type: 'special' },
  { path: '../the-path-campaign/locations/village-in-the-mist/',                  type: 'village' },
];

// Events live in a single flat folder — occurrences rather than places, so they
// carry no grid coordinate, tarot card, or Glossary entry.
const EVENTS_URL = '../the-path-campaign/lore/events/';

// Stories are the tales The Host tells at the Cloudburst Inn — self-contained
// one-shots the players take the parts in. They carry no grid position.
const STORIES_URL = '../the-path-campaign/lore/stories/';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Safely escape a string for HTML insertion. */
function escapeHtml(text) {
  if (typeof text !== 'string') return text;
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/**
 * Convert a multi-line YAML text block into readable HTML.
 * Double newlines (blank lines) become <br><br>; single newlines become <br>.
 * Handles both Unix (\n) and Windows (\r\n) line endings.
 *
 * Also renders the small subset of Markdown the campaign YAML actually uses:
 * **bold**, *italic*, and `- ` bullet lists. Campaign files have long been
 * authored with these, so without this they render as literal asterisks and
 * dashes.
 */
function formatDescription(text) {
  if (!text) return '';

  // Bold runs first, so by the time italics are matched no ** pairs remain and
  // a plain single-asterisk pattern can't chew into them.
  const inline = s => s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

  const lines = text.trim().replace(/\r\n?/g, '\n').split('\n');

  // Group consecutive bullet lines into list blocks, everything else into text
  // blocks, so a <ul> is emitted as a block rather than <br>-joined lines.
  const parts = [];
  for (const line of lines) {
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const last = parts[parts.length - 1];
    if (bullet) {
      if (last && last.type === 'list') last.lines.push(bullet[1]);
      else parts.push({ type: 'list', lines: [bullet[1]] });
    } else {
      if (last && last.type === 'text') last.lines.push(line);
      else parts.push({ type: 'text', lines: [line] });
    }
  }

  return parts.map(part => {
    if (part.type === 'list') {
      return `<ul class="md-list">${part.lines.map(l => `<li>${inline(l)}</li>`).join('')}</ul>`;
    }
    return part.lines
      .join('\n')
      .replace(/\n{2,}/g, '\n\n')
      .trim()
      .split('\n\n')
      .filter(Boolean)
      .map(para => inline(para.replace(/\n/g, '<br>')))
      .join('<br><br>');
  }).filter(Boolean).join('');
}

/** Return the modifier name regardless of whether it's a string or {name:…} object. */
function getModifierName(mod) {
  return typeof mod === 'object' ? mod.name : mod;
}

/**
 * Modifier as a single label, carrying its value where it has one:
 * "Nothing(2)" for the numeric ones, "Linked (Meteorite Lab)" for a named
 * target, plain "Inhabited" for the rest.
 */
function formatModifier(mod) {
  const name = getModifierName(mod);
  const value = typeof mod === 'object' ? mod.value : undefined;
  if (value === undefined || value === null || value === '') return name;
  return typeof value === 'number' ? `${name}(${value})` : `${name} (${value})`;
}

/**
 * Hover text for a path grid cell: which physical card represents it, then the
 * location's own modifiers, one per line. Takes either a location object (as
 * the creator holds) or the { card, modifiers } shape loadLocationGridInfo
 * returns.
 */
function gridCellTooltip(loc) {
  if (!loc) return '';
  const card = loc.card || tarotCardName(loc.tarotCard);
  const mods = Array.isArray(loc.modifiers) ? loc.modifiers.map(formatModifier) : [];
  return [card, ...mods].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------
// Tarot cards — Path locations carry `tarotCard: { type, number }`.
// type: Major | Wands | Swords | Discs | Goblets (also the sort order).
// number: 0–21 for Major; Ace=1 … 10, Page=11, Knight=12, Queen=13, King=14.
// ---------------------------------------------------------------------------
const TAROT_TYPES = ['Major', 'Wands', 'Swords', 'Discs', 'Goblets'];

const MAJOR_ARCANA = [
  'The Fool', 'The Magician', 'The High Priestess', 'The Empress', 'The Emperor',
  'The Hierophant', 'The Lovers', 'The Chariot', 'Strength', 'The Hermit',
  'Wheel of Fortune', 'Justice', 'The Hanged Man', 'Death', 'Temperance',
  'The Devil', 'The Tower', 'The Star', 'The Moon', 'The Sun', 'Judgement', 'The World',
];

const TAROT_COURT = { 1: 'Ace', 11: 'Page', 12: 'Knight', 13: 'Queen', 14: 'King' };

function toRoman(n) {
  return [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].reduce((out, [value, numeral]) => {
    while (n >= value) { out += numeral; n -= value; }
    return out;
  }, '');
}

/** Display name for a tarot card, e.g. "XV The Devil" or "Knight of Discs". */
function tarotCardName(card) {
  if (!card) return '';
  // Tolerate a hand-authored string ("9 of Goblets") as well as { type, number }.
  if (typeof card === 'string') return card.trim();
  if (card.type === 'Major') {
    return `${card.number === 0 ? '0' : toRoman(card.number)} ${MAJOR_ARCANA[card.number]}`;
  }
  return `${TAROT_COURT[card.number] || card.number} of ${card.type}`;
}

/** Escape a value for use inside a double-quoted HTML attribute (quotes included). */
function escapeAttr(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * A small button that copies `url` to the clipboard instead of opening it —
 * handy for pasting a track into a Watch2Gether room. Click handling lives in
 * the delegated listener below, so any page that loads utils.js gets it free.
 */
const COPY_GLYPH = '⧉';

function copyLinkButton(url, label) {
  const title = `Copy link${label ? ` to “${label}”` : ''}`;
  return `<button type="button" class="copy-link-btn" data-copy-url="${escapeAttr(url)}" title="${escapeAttr(title)}" aria-label="${escapeAttr(title)}">${COPY_GLYPH}</button>`;
}

/** Copy `text` to the clipboard; falls back to execCommand where the async API is unavailable. */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    // Fall through to the legacy path below.
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText = 'position:fixed;top:-1000px;opacity:0;';
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
  textarea.remove();
  return copied;
}

// One delegated handler for every copy button on the page, present or future.
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-copy-url]');
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  const copied = await copyToClipboard(button.dataset.copyUrl);
  button.textContent = copied ? '✓' : '✗';
  button.classList.add(copied ? 'copied' : 'copy-failed');
  clearTimeout(button.dataset.resetTimer);
  button.dataset.resetTimer = setTimeout(() => {
    button.textContent = COPY_GLYPH;
    button.classList.remove('copied', 'copy-failed');
  }, 1200);
});

/**
 * Turn a single-video YouTube link into one that plays on repeat. A watch page
 * ignores `loop`, so this points at the embed player instead, which loops a
 * single video only when `playlist` names that same video. Links to playlists
 * (`list=`), YouTube Music and anything else come back unchanged: those keep
 * their own play order.
 */
function loopingYouTubeUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch (error) { return url; }
  const host = parsed.hostname.replace(/^www\.|^m\./, '');
  let videoId = null;
  if (host === 'youtube.com' && parsed.pathname === '/watch') videoId = parsed.searchParams.get('v');
  else if (host === 'youtu.be') videoId = parsed.pathname.slice(1);
  if (!videoId || !/^[\w-]{11}$/.test(videoId) || parsed.searchParams.has('list')) return url;

  const params = new URLSearchParams({ autoplay: '1', loop: '1', playlist: videoId });
  const start = parseInt(parsed.searchParams.get('t') || parsed.searchParams.get('start') || '', 10);
  if (start > 0) params.set('start', String(start));
  return `https://www.youtube.com/embed/${videoId}?${params}`;
}

/**
 * Inline links for a `soundtracks: [{ name, url }]` field; opens in a new tab,
 * looping single YouTube videos, plus a copy button that copies the original link.
 * A track with `loop: false` keeps its plain link: needed for videos whose
 * uploader has turned off embedding, which the embed player refuses to play.
 */
function soundtrackLinks(soundtracks) {
  if (!Array.isArray(soundtracks) || soundtracks.length === 0) return '';
  return soundtracks
    .map(track => {
      const href = track.loop === false ? track.url : loopingYouTubeUrl(track.url);
      return `<span class="soundtrack-item"><a class="soundtrack-link" href="${escapeAttr(href)}" target="_blank" rel="noopener">♪ ${escapeHtml(track.name)}</a>${copyLinkButton(track.url, track.name)}</span>`;
    })
    .join('');
}

/**
 * Resolve location ids to what a path grid needs for each cell: the physical
 * card that represents it and the location's own modifiers. Reads each
 * location's own `tarotCard` and `modifiers` fields. Special locations
 * (Village in the Mist, The Undergate, Vanishing Mist) are YAML cards in
 * their own LOCATION_FOLDERS entry, so they resolve like any other location.
 * Returns id -> { name, card, modifiers }, leaving out ids it can't resolve.
 */

async function loadLocationGridInfo(ids) {
  const info = {};

  // Folder membership is already known offline from the generated content index,
  // which avoids a round of 404s per location; probe the folders if it's absent.
  const indexedFolder = id => {
    if (typeof CONTENT_INDEX === 'undefined') return null;
    return LOCATION_FOLDERS.map(f => f.path).find(path => (CONTENT_INDEX[path] || []).includes(`${id}.yaml`)) || null;
  };

  await Promise.all([...new Set(ids)].map(async id => {
    const indexed = indexedFolder(id);
    for (const folder of indexed ? [indexed] : LOCATION_FOLDERS.map(f => f.path)) {
      try {
        const response = await fetch(`${folder}${id}.yaml`);
        if (!response.ok) continue;
        const loc = jsyaml.load(await response.text());
        info[id] = { name: loc.name, card: tarotCardName(loc.tarotCard), modifiers: loc.modifiers };
        return;
      } catch (e) {
        // Try the next folder.
      }
    }
    // Not found in any folder: leave the id out; callers show no tooltip.
  }));

  return info;
}

// ---------------------------------------------------------------------------
// Hover tooltips — any element carrying data-hover-tip gets one, on any page
// that loads utils.js. A single element positioned with fixed coordinates is
// used rather than a CSS ::before, because the grid tables sit inside
// overflow:auto wrappers that would clip a tooltip drawn inside the cell.
// ---------------------------------------------------------------------------
let hoverTipEl = null;

function showHoverTip(target) {
  const text = target.dataset.hoverTip;
  if (!text) return;
  if (!hoverTipEl) {
    hoverTipEl = document.createElement('div');
    hoverTipEl.className = 'hover-tip';
    document.body.appendChild(hoverTipEl);
  }
  hoverTipEl.textContent = text;
  hoverTipEl.classList.add('visible');

  // Prefer above the cell, flip below when there's no room, and keep the
  // tooltip inside the viewport horizontally.
  const cell = target.getBoundingClientRect();
  const tip = hoverTipEl.getBoundingClientRect();
  const left = Math.max(8, Math.min(cell.left + cell.width / 2 - tip.width / 2, window.innerWidth - tip.width - 8));
  const above = cell.top - tip.height - 8;
  hoverTipEl.style.left = `${left}px`;
  hoverTipEl.style.top = `${above < 8 ? cell.bottom + 8 : above}px`;
}

function hideHoverTip() {
  if (hoverTipEl) hoverTipEl.classList.remove('visible');
}

document.addEventListener('mouseover', event => {
  const target = event.target.closest('[data-hover-tip]');
  if (target) showHoverTip(target);
  else hideHoverTip();
});
document.addEventListener('focusin', event => {
  const target = event.target.closest('[data-hover-tip]');
  if (target) showHoverTip(target);
});
document.addEventListener('focusout', hideHoverTip);
// Capture phase so the tooltip also follows scrolling of the grid's own wrapper.
window.addEventListener('scroll', hideHoverTip, true);

/** Sort comparator: by type (Major first), then number. Cardless entries sort last. */
function compareTarotCards(a, b) {
  if (!a || !b) return !a - !b;
  return TAROT_TYPES.indexOf(a.type) - TAROT_TYPES.indexOf(b.type) || a.number - b.number;
}

/**
 * Fetch a directory listing and return all immediate subdirectory names found
 * in it (e.g. ["mist", "beasts", "spider-queen"]).
 * Matches href="name/" patterns — excludes parent links (../) and absolute paths.
 */
async function discoverFolders(folderUrl) {
  try {
    const response = await fetch(folderUrl);
    if (!response.ok) return [];
    const html = await response.text();
    const matches = html.match(/href="([a-zA-Z][a-zA-Z0-9\-_]*\/)"/g) || [];
    return matches.map(m => m.match(/href="([^"]+)"/)[1].replace(/\/$/, ''));
  } catch (e) {
    return [];
  }
}

/**
 * Fetch a directory listing and return all .yaml filenames found in it.
 * Returns an empty array if the fetch fails or the directory isn't listable.
 */
async function discoverYamlFiles(folderUrl) {
  if (typeof CONTENT_INDEX !== 'undefined' && CONTENT_INDEX[folderUrl]) {
    return CONTENT_INDEX[folderUrl];
  }
  try {
    const response = await fetch(folderUrl);
    if (!response.ok) return [];
    const html = await response.text();
    const matches = html.match(/href="([^"]+\.yaml)"/g) || [];
    return matches.map(m => m.match(/href="([^"]+)"/)[1]);
  } catch (e) {
    return [];
  }
}

/**
 * Load and parse modifier descriptions from path-mechanics.yaml.
 * Returns a map of lowercase modifier name → { description, counterplay, valueRange }.
 * `fetchOptions` is passed straight to fetch (e.g. { cache: 'no-cache' } to revalidate).
 */
async function loadModifierDescriptions(fetchOptions) {
  const descriptions = {};
  try {
    const response = await fetch('../the-path-campaign/mechanics/path-mechanics.yaml', fetchOptions);
    if (!response.ok) return descriptions;
    const mechanics = jsyaml.load(await response.text());
    if (mechanics.modifiers && mechanics.modifiers.list) {
      mechanics.modifiers.list.forEach(mod => {
        descriptions[mod.name.toLowerCase()] = {
          description: mod.description,
          counterplay: mod.counterplay,
          valueRange: mod.valueRange,
        };
      });
    }
  } catch (e) {
    console.warn('Could not load modifier descriptions:', e);
  }
  return descriptions;
}

// ---------------------------------------------------------------------------
// Path library loader — discovers, loads, and sorts all YAML paths.
// Used by path-library.js (index page cards)
// and paths.html (path library page).
// ---------------------------------------------------------------------------
const PATH_LIBRARY_URL = '../the-path-campaign/example-path/path-library/';

async function loadPathLibrary() {
  const filenames = await discoverYamlFiles(PATH_LIBRARY_URL);
  const examples = [];

  await Promise.all(filenames.map(async (filename) => {
    const id = filename.replace('.yaml', '');
    try {
      const r = await fetch(`${PATH_LIBRARY_URL}${filename}`);
      if (!r.ok) return;
      const data = jsyaml.load(await r.text());
      data.id = id;
      examples.push(data);
    } catch (e) {
      console.warn(`Failed to load path ${filename}:`, e);
    }
  }));

  examples.sort((a, b) => {
    const ta = a.tier ?? Infinity, tb = b.tier ?? Infinity;
    if (ta !== tb) return ta - tb;
    const ra = a.personal_ranking ?? Infinity, rb = b.personal_ranking ?? Infinity;
    return ra - rb;
  });

  return examples;
}
