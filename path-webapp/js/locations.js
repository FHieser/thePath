// All Locations Overview Page
let allLocations = {};
let knownModifiers = []; // Populated from loaded location data
let knownTiers = [];     // Likewise, e.g. ['1', '2', '3']
let modifierDescriptions = {};
let searchIndex = {};    // location id -> lowercase text the search box matches against

// Filter state. Single-choice fields hold '' for "any"; the tri-state maps hold
// key -> 'include' | 'exclude' (absent = neutral).
const filters = { q: '', stability: '', layer: '', tier: '', modifiers: {}, tarot: {} };

// Filter rows render in this fixed order:
// Stability → Layer → Alignment → Tarot → Tier → Modifiers.
const STABILITY_OPTIONS = [['', 'Any'], ['Stable', 'Stable'], ['Unstable', 'Unstable']];
const LAYER_OPTIONS = [['', 'All'], ['surface', 'Surface'], ['underground', 'Underground'], ['starfall', 'Starfall City']];
const LAYER_CHIPS = ['Cave Mouth', 'Mushroom Circle'];
const ALIGNMENT_CHIPS = ['Flame-Touched', 'Mist-Touched'];
// Modifiers that already have a home in a dedicated row; the Modifiers row shows the rest.
const ROW_MODIFIERS = ['Stable', 'Unstable', 'Underground', ...LAYER_CHIPS, ...ALIGNMENT_CHIPS];

const TAROT_LABELS = { Major: 'Major Arcana', Wands: 'Wands', Swords: 'Swords', Discs: 'Discs', Goblets: 'Goblets' };
const TRI_STATE_HINT = 'Click to require · again to exclude · again to clear';

// Helper function to check if a location has a specific modifier
// Handles both object {name: "..."} and string formats
function hasModifier(location, modifierName) {
    if (!location.modifiers || !Array.isArray(location.modifiers)) return false;
    return location.modifiers.some(mod => {
        const name = typeof mod === 'object' ? mod.name : mod;
        return name.toLowerCase() === modifierName.toLowerCase();
    });
}

// ---------------------------------------------------------------------------
// Data loading — stale-while-revalidate.
// The last good dataset is kept in localStorage, so a repeat visit renders
// instantly from it; the YAML is then re-fetched in the background and the
// page re-renders only if something actually changed. Only the fields the
// overview cards use are stored, keeping the cache small (the full YAML is
// ~0.5 MB; the slim copy is a fraction of that).
// Bump LOCATIONS_CACHE_VERSION whenever slimLocation() changes shape.
// ---------------------------------------------------------------------------
const LOCATIONS_CACHE_KEY = 'thePath.locationsOverview';
const LOCATIONS_CACHE_VERSION = 1;

function slimLocation(data, folderType) {
    return {
        name: data.name,
        tier: data.tier,
        description: data.description,
        modifiers: data.modifiers,
        difficulty: data.difficulty,
        tarotCard: data.tarotCard,
        featureCount: Array.isArray(data.features) ? data.features.length : 0,
        _folderType: folderType,
    };
}

function readLocationCache() {
    try {
        const cached = JSON.parse(localStorage.getItem(LOCATIONS_CACHE_KEY));
        return cached && cached.version === LOCATIONS_CACHE_VERSION ? cached.data : null;
    } catch (error) {
        return null;
    }
}

function writeLocationCache(data) {
    try {
        localStorage.setItem(LOCATIONS_CACHE_KEY, JSON.stringify({ version: LOCATIONS_CACHE_VERSION, savedAt: Date.now(), data }));
    } catch (error) {
        // Storage full or disabled (private mode): the page still works, just uncached.
    }
}

// Fetch every location YAML in parallel and reduce each to its slim form.
async function fetchLocationData(fetchOptions) {
    // Village areas live on the village page; the village itself is the special Path card.
    const folders = LOCATION_FOLDERS.filter(folder => folder.type !== 'village');

    const [descriptions, perFolder] = await Promise.all([
        loadModifierDescriptions(fetchOptions),
        Promise.all(folders.map(async ({ path: folderPath, type: folderType }) => {
            const filenames = (await discoverYamlFiles(folderPath))
                .filter(filename => !filename.includes('template') && !filename.includes('mechanics'));
            return Promise.all(filenames.map(async filename => {
                try {
                    const response = await fetch(`${folderPath}${filename}`, fetchOptions);
                    if (!response.ok) return null;
                    const data = jsyaml.load(await response.text());
                    // Skip catalog files that share a folder with locations (village upgrades.yaml, levels.yaml).
                    if (!data || !data.name) return null;
                    const id = filename.replace('.yaml', '').replace('-card', '');
                    return [id, slimLocation(data, folderType)];
                } catch (error) {
                    console.warn(`Failed to load ${filename}:`, error);
                    return null;
                }
            }));
        })),
    ]);

    // Only the tooltip text is used on this page.
    const modifierText = {};
    Object.entries(descriptions).forEach(([name, mod]) => { modifierText[name] = { description: mod.description || '' }; });

    return { locations: Object.fromEntries(perFolder.flat().filter(Boolean)), modifierDescriptions: modifierText };
}

function applyLocationData(data) {
    allLocations = data.locations;
    modifierDescriptions = data.modifierDescriptions;
    collectFacets();
    buildSearchIndex();
    // Drop filters for values that no longer exist (or came from a stale URL),
    // or they would silently hide everything.
    Object.keys(filters.modifiers).forEach(mod => { if (!knownModifiers.includes(mod)) delete filters.modifiers[mod]; });
    Object.keys(filters.tarot).forEach(type => { if (!TAROT_TYPES.includes(type)) delete filters.tarot[type]; });
    if (filters.tier && !knownTiers.includes(filters.tier)) filters.tier = '';
    renderFilterPanel();
    onFiltersChanged();
}

let dataStatusTimer;
function setDataStatus(text, clearAfterMs) {
    const el = document.getElementById('data-status');
    if (!el) return;
    el.textContent = text;
    clearTimeout(dataStatusTimer);
    if (clearAfterMs) dataStatusTimer = setTimeout(() => { el.textContent = ''; }, clearAfterMs);
}

async function loadLocations() {
    const cached = readLocationCache();
    if (cached) {
        applyLocationData(cached);
        setDataStatus('Checking for updates…');
    }

    try {
        // With a cached copy on screen, force revalidation past the HTTP cache so
        // fresh edits show up; unchanged files come back as cheap 304s.
        const fresh = await fetchLocationData(cached ? { cache: 'no-cache' } : undefined);
        // An empty result means the network failed, not that every location was deleted.
        if (Object.keys(fresh.locations).length === 0) throw new Error('No locations could be loaded');

        const changed = !cached || JSON.stringify(fresh) !== JSON.stringify(cached);
        if (changed) {
            writeLocationCache(fresh);
            applyLocationData(fresh);
        }
        setDataStatus(cached && changed ? 'Updated with the latest data' : '', 4000);
    } catch (error) {
        console.error('Error loading locations:', error);
        if (cached) {
            setDataStatus('Could not check for updates — showing saved data');
        } else {
            document.getElementById('locations-container').innerHTML = '<p class="error">Error loading locations data.</p>';
        }
    }
}

// ---------------------------------------------------------------------------
// Facets & matching
// ---------------------------------------------------------------------------

/** Which section a location belongs to — the same split the page headings use. */
function layerOf(location) {
    if (location._folderType === 'starfall-city') return 'starfall';
    return hasModifier(location, 'Underground') ? 'underground' : 'surface';
}

/** Tier as a plain number string ('2'), tolerating values like "Tier 2 Exploration". */
function tierOf(location) {
    const match = String(location.tier ?? '').match(/\d+/);
    return match ? match[0] : '';
}

// Collect the modifier names and tiers that actually occur in the data
function collectFacets() {
    const modSet = new Set();
    const tierSet = new Set();
    Object.values(allLocations).forEach(loc => {
        if (Array.isArray(loc.modifiers)) loc.modifiers.forEach(mod => modSet.add(getModifierName(mod)));
        if (tierOf(loc)) tierSet.add(tierOf(loc));
    });
    knownModifiers = Array.from(modSet).sort();
    knownTiers = Array.from(tierSet).sort((a, b) => a - b);
}

function buildSearchIndex() {
    searchIndex = {};
    Object.entries(allLocations).forEach(([id, loc]) => {
        searchIndex[id] = [
            loc.name,
            loc.description,
            ...(Array.isArray(loc.modifiers) ? loc.modifiers.map(formatModifier) : []),
            tarotCardName(loc.tarotCard),
        ].filter(Boolean).join(' ').toLowerCase();
    });
}

/** Every key in a tri-state map must hold: 'include' → test passes, 'exclude' → it fails. */
function matchesTriState(map, test) {
    return Object.entries(map).every(([key, state]) => (state === 'include') === test(key));
}

function filterLocations() {
    const terms = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
    // A location holds a single card, so required tarot suits match ANY rather than ALL
    const tarotIncludes = Object.keys(filters.tarot).filter(type => filters.tarot[type] === 'include');
    const tarotExcludes = Object.keys(filters.tarot).filter(type => filters.tarot[type] === 'exclude');

    return Object.entries(allLocations).filter(([id, location]) => {
        if (terms.length && !terms.every(term => searchIndex[id].includes(term))) return false;
        if (filters.stability && !hasModifier(location, filters.stability)) return false;
        if (filters.layer && layerOf(location) !== filters.layer) return false;
        if (filters.tier && tierOf(location) !== filters.tier) return false;
        if (!matchesTriState(filters.modifiers, mod => hasModifier(location, mod))) return false;
        const type = location.tarotCard?.type;
        return (tarotIncludes.length === 0 || tarotIncludes.includes(type)) && !tarotExcludes.includes(type);
    });
}

// ---------------------------------------------------------------------------
// Location cards
// ---------------------------------------------------------------------------

function renderLocations() {
    const container = document.getElementById('locations-container');
    // Typing before the first load finishes shouldn't replace "Loading…" with "no matches".
    if (Object.keys(allLocations).length === 0) return;
    const filteredLocations = filterLocations()
        .sort(([, a], [, b]) => compareTarotCards(a.tarotCard, b.tarotCard) || a.name.localeCompare(b.name));

    const total = Object.keys(allLocations).length;
    document.getElementById('result-count').textContent =
        filteredLocations.length === total ? `${total} locations` : `${filteredLocations.length} of ${total} locations`;

    if (filteredLocations.length === 0) {
        container.innerHTML = '<p class="no-results">No locations match the current filters. <button type="button" class="link-button" data-action="clear">Clear all filters</button></p>';
        return;
    }

    const sections = [
        ['surface', 'Surface Locations'],
        ['underground', 'Underground Locations'],
        ['starfall', 'Starfall City'],
    ];

    container.innerHTML = sections.map(([layer, heading]) => {
        const inLayer = filteredLocations.filter(([, loc]) => layerOf(loc) === layer);
        if (inLayer.length === 0) return '';
        return `<div class="section-divider"><h2>${heading}</h2></div>
            <div class="locations-grid">${inLayer.map(([id, loc]) => createLocationCard(id, loc)).join('')}</div>`;
    }).join('');
}

// Create location card HTML
function createLocationCard(id, location) {
    const modifierTags = (location.modifiers || []).map(mod => {
        const modName = getModifierName(mod);
        const modValue = typeof mod === 'object' ? mod.value : undefined;
        const modLabel = modValue !== undefined ? `${modName} (${modValue})` : modName;
        const cssClass = modName.toLowerCase().replace(/\s+/g, '-');
        const modData = modifierDescriptions[modName.toLowerCase()];
        const tooltip = modData ? modData.description.trim() : '';
        return `<span class="modifier-tag modifier-tooltip ${cssClass}" data-tooltip="${escapeHtml(tooltip)}">${modLabel}</span>`;
    }).join('');

    const featureCount = location.featureCount || 0;

    return `
        <a href="location.html?id=${id}" class="location-overview-card">
            <h3>${location.name}</h3>
            ${location.tier ? `<div class="location-tier">${location.tier}</div>` : ''}
            <div class="location-overview-desc">${location.description}</div>
            <div class="location-modifiers">${modifierTags}</div>
            <div class="location-stats">
                ${location.difficulty ? `<span>Difficulty ${location.difficulty}</span>` : ''}
                ${location.tarotCard ? `<span>${tarotCardName(location.tarotCard)}</span>` : ''}
                <span>${featureCount} Features</span>
            </div>
        </a>
    `;
}

// ---------------------------------------------------------------------------
// Filter panel — rendered once per dataset, then kept in sync by toggling
// classes, so a click never rebuilds the buttons (keyboard focus stays put).
// ---------------------------------------------------------------------------

function segmentedControl(field, options, ariaLabel) {
    const buttons = options.map(([value, label]) =>
        `<button type="button" data-action="set" data-field="${field}" data-value="${escapeAttr(value)}">${escapeHtml(label)}</button>`).join('');
    return `<div class="segmented" role="group" aria-label="${escapeAttr(ariaLabel)}">${buttons}</div>`;
}

function triStateChips(group, entries) {
    return entries.map(([key, label]) =>
        `<button type="button" class="filter-chip" data-action="cycle" data-group="${group}" data-key="${escapeAttr(key)}" data-label="${escapeAttr(label)}" title="${TRI_STATE_HINT}">${escapeHtml(label)}</button>`).join('');
}

function filterRow(label, content) {
    return content ? `<span class="filter-label">${label}</span><div class="filter-options">${content}</div>` : '';
}

function renderFilterPanel() {
    const present = mods => mods.filter(mod => knownModifiers.includes(mod)).map(mod => [mod, mod]);
    const layerChips = present(LAYER_CHIPS);
    const otherModifiers = knownModifiers.filter(mod => !ROW_MODIFIERS.includes(mod)).map(mod => [mod, mod]);

    document.getElementById('filter-panel').innerHTML = [
        filterRow('Stability', segmentedControl('stability', STABILITY_OPTIONS, 'Stability')),
        filterRow('Layer', segmentedControl('layer', LAYER_OPTIONS, 'Layer')
            + (layerChips.length ? `<span class="chip-sep"></span>${triStateChips('modifiers', layerChips)}` : '')),
        filterRow('Alignment', triStateChips('modifiers', present(ALIGNMENT_CHIPS))),
        filterRow('Tarot', triStateChips('tarot', TAROT_TYPES.map(type => [type, TAROT_LABELS[type]]))),
        filterRow('Tier', knownTiers.length ? segmentedControl('tier', [['', 'All'], ...knownTiers.map(t => [t, t])], 'Tier') : ''),
        filterRow('Modifiers', triStateChips('modifiers', otherModifiers)),
        `<p class="filter-legend">Chips: click once to require <span class="legend-include">✓</span>, twice to exclude <span class="legend-exclude">✕</span>, a third time to clear.</p>`,
    ].join('');
}

/** Reflect `filters` onto the already-rendered buttons. */
function syncFilterPanel() {
    const panel = document.getElementById('filter-panel');
    panel.querySelectorAll('[data-action="set"]').forEach(btn => {
        const on = filters[btn.dataset.field] === btn.dataset.value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
    });
    panel.querySelectorAll('[data-action="cycle"]').forEach(btn => {
        const state = filters[btn.dataset.group][btn.dataset.key];
        btn.classList.toggle('include', state === 'include');
        btn.classList.toggle('exclude', state === 'exclude');
        const spoken = state === 'include' ? 'required' : state === 'exclude' ? 'excluded' : 'any';
        btn.setAttribute('aria-label', `${btn.dataset.label}: ${spoken}`);
    });
}

/** Active filters as removable chips, in the same row order as the panel. */
function activeFilterChips() {
    const label = (options, value) => (options.find(([v]) => v === value) || [, value])[1];
    const chips = [];
    if (filters.q) chips.push([`“${filters.q}”`, 'data-field="q"']);
    if (filters.stability) chips.push([filters.stability, 'data-field="stability"']);
    if (filters.layer) chips.push([label(LAYER_OPTIONS, filters.layer), 'data-field="layer"']);

    const triChip = (group, key, text) => {
        const state = filters[group][key];
        if (state) chips.push([`${state === 'include' ? '✓' : '✕'} ${text}`, `data-group="${group}" data-key="${escapeAttr(key)}"`]);
    };
    LAYER_CHIPS.forEach(mod => triChip('modifiers', mod, mod));
    ALIGNMENT_CHIPS.forEach(mod => triChip('modifiers', mod, mod));
    TAROT_TYPES.forEach(type => triChip('tarot', type, TAROT_LABELS[type]));
    if (filters.tier) chips.push([`Tier ${filters.tier}`, 'data-field="tier"']);
    knownModifiers.filter(mod => !ROW_MODIFIERS.includes(mod)).forEach(mod => triChip('modifiers', mod, mod));
    return chips;
}

function renderActiveFilters() {
    const chips = activeFilterChips();
    const container = document.getElementById('active-filters');
    container.innerHTML = chips.length === 0 ? '' :
        chips.map(([text, attrs]) =>
            `<button type="button" class="active-chip" data-action="remove" ${attrs} aria-label="Remove filter ${escapeAttr(text)}">${escapeHtml(text)}<span aria-hidden="true">×</span></button>`).join('')
        + '<button type="button" class="link-button clear-all" data-action="clear">Clear all</button>';

    // Count shown on the mobile toggle excludes the search, which stays visible anyway.
    const count = chips.length - (filters.q ? 1 : 0);
    document.getElementById('filter-toggle').textContent = count ? `Filters (${count})` : 'Filters';
}

function clearAllFilters() {
    Object.assign(filters, { q: '', stability: '', layer: '', tier: '', modifiers: {}, tarot: {} });
    document.getElementById('location-search').value = '';
}

function handleFilterClick(event) {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const { action, field, value, group, key } = btn.dataset;

    if (action === 'set') {
        filters[field] = value;
    } else if (action === 'cycle') {
        // neutral → include → exclude → neutral
        const current = filters[group][key];
        if (!current) filters[group][key] = 'include';
        else if (current === 'include') filters[group][key] = 'exclude';
        else delete filters[group][key];
    } else if (action === 'remove') {
        if (group) delete filters[group][key];
        else filters[field] = '';
        if (field === 'q') document.getElementById('location-search').value = '';
    } else if (action === 'clear') {
        clearAllFilters();
    }
    onFiltersChanged();
}

function onFiltersChanged() {
    syncFilterPanel();
    renderActiveFilters();
    renderLocations();
    writeFiltersToUrl();
}

// ---------------------------------------------------------------------------
// URL state — filters live in the query string (?layer=underground&mod=Cave Mouth,!Inhabited)
// so a filtered view survives Back from a location page and can be bookmarked.
// '!' marks an excluded chip.
// ---------------------------------------------------------------------------

function writeFiltersToUrl() {
    const params = new URLSearchParams();
    const triParam = map => Object.entries(map).map(([key, state]) => (state === 'exclude' ? '!' : '') + key).join(',');
    if (filters.q) params.set('q', filters.q);
    if (filters.stability) params.set('stability', filters.stability);
    if (filters.layer) params.set('layer', filters.layer);
    if (filters.tier) params.set('tier', filters.tier);
    if (Object.keys(filters.modifiers).length) params.set('mod', triParam(filters.modifiers));
    if (Object.keys(filters.tarot).length) params.set('tarot', triParam(filters.tarot));
    const query = params.toString();
    history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
}

function readFiltersFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const oneOf = (options, value) => (options.some(([v]) => v === value) ? value : '');
    const triMap = raw => {
        const map = {};
        (raw || '').split(',').map(s => s.trim()).filter(Boolean).forEach(entry => {
            if (entry.startsWith('!')) map[entry.slice(1)] = 'exclude';
            else map[entry] = 'include';
        });
        return map;
    };
    filters.q = params.get('q') || '';
    filters.stability = oneOf(STABILITY_OPTIONS, params.get('stability'));
    filters.layer = oneOf(LAYER_OPTIONS, params.get('layer'));
    filters.tier = params.get('tier') || ''; // validated against the data once it loads
    filters.modifiers = triMap(params.get('mod'));
    filters.tarot = triMap(params.get('tarot'));
}

function setupFilters() {
    readFiltersFromUrl();

    const search = document.getElementById('location-search');
    search.value = filters.q;
    search.addEventListener('input', () => {
        filters.q = search.value.trim();
        onFiltersChanged();
    });

    document.getElementById('filter-panel').addEventListener('click', handleFilterClick);
    document.getElementById('active-filters').addEventListener('click', handleFilterClick);
    document.getElementById('locations-container').addEventListener('click', handleFilterClick);

    // Phones: the rows fold behind a toggle; the search box stays visible.
    const toggle = document.getElementById('filter-toggle');
    toggle.addEventListener('click', () => {
        const open = document.getElementById('filter-panel').classList.toggle('open');
        toggle.setAttribute('aria-expanded', String(open));
    });
}

// Initialize on page load
document.addEventListener('DOMContentLoaded', () => {
    setupFilters();
    loadLocations();
});
