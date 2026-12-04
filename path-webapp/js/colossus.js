// Colossus detail page - Dedicated renderer for multi-segment adversaries
// Splits multi-document YAML by top-level keys instead of --- separators
let colossusDocs = null;

document.addEventListener('DOMContentLoaded', async () => {
    const urlParams = new URLSearchParams(window.location.search);
    const colossusId = urlParams.get('id');

    if (!colossusId) {
        displayError('No colossus specified');
        return;
    }

    // Colossi can live in any adversary folder (siege, crystal-plague, ...)
    const colossusPaths = ADVERSARY_FOLDERS.map(({ path }) => `${path}${colossusId}.yaml`);

    try {
        let yamlText = null;

        for (const path of colossusPaths) {
            try {
                const response = await fetch(path);
                if (response.ok) {
                    yamlText = await response.text();
                    break;
                }
            } catch (e) {
                continue;
            }
        }

        if (!yamlText) {
            displayError(`Colossus "${colossusId}" not found`);
            return;
        }

        // Strip --- separators, then split by top-level "name:" or "lore:" keys
        const cleaned = yamlText.replace(/^---\s*$/gm, '');
        const docTexts = cleaned.split(/\n(?=name:|lore:)/).filter(s => s.trim());
        colossusDocs = docTexts.map(text => jsyaml.load(text));

        const selectedPhase = parseInt(urlParams.get('phase')) || null;
        displayColossus(colossusDocs, selectedPhase);
    } catch (error) {
        console.error('Full error:', error);
        displayError(`Failed to load colossus: ${error.message}`);
    }
});

function selectPhase(phaseNum) {
    displayColossus(colossusDocs, phaseNum);
}

// An item without a `phase` field belongs to every phase; `phase` may be a number or a list
function inPhase(item, phaseNum) {
    if (phaseNum === null || item.phase === undefined || item.phase === null) return true;
    return Array.isArray(item.phase) ? item.phase.includes(phaseNum) : item.phase === phaseNum;
}

function displayColossus(docs, selectedPhase) {
    const container = document.getElementById('adversary-content');
    const framework = docs[0];

    // Separate segments and lore document
    const allSegments = [];
    let loreDoc = null;
    for (let i = 1; i < docs.length; i++) {
        const doc = docs[i];
        if (doc && doc.segment_of) {
            allSegments.push(doc);
        } else if (doc && doc.lore && !doc.name) {
            loreDoc = doc;
        }
    }

    // Phased colossi (e.g. The Sleeper) show one phase at a time
    const phases = Array.isArray(framework.phases) ? framework.phases : null;
    let phase = null;
    if (phases) {
        phase = phases.find(p => p.phase === selectedPhase) || phases[0];
        const url = new URL(window.location);
        url.searchParams.set('phase', phase.phase);
        history.replaceState(null, '', url);
    }
    const phaseNum = phase ? phase.phase : null;

    const segments = allSegments.filter(seg => inPhase(seg, phaseNum));
    const features = (framework.features || []).filter(f => inPhase(f, phaseNum));
    const segmentNames = new Set(segments.map(seg => seg.name));
    const adjacency = framework.adjacency && phase
        ? Object.fromEntries(Object.entries(framework.adjacency).filter(([name]) => segmentNames.has(name)))
        : framework.adjacency;

    const tierCategory = `Tier ${phase && phase.tier ? phase.tier : framework.tier} ${framework.category}`;

    const phaseSelector = phases ? `
        <div class="tier-selector">
            ${phases.map(p => `
                <button class="tier-btn ${p.phase === phaseNum ? 'active' : ''}"
                        onclick="selectPhase(${p.phase})">Phase ${p.phase}</button>
            `).join('')}
        </div>
    ` : '';

    // Format thresholds
    const thresholds = phase && phase.thresholds ? phase.thresholds : framework.thresholds;
    let thresholdsText = 'None';
    if (thresholds) {
        thresholdsText = typeof thresholds === 'object'
            ? `${thresholds.major}/${thresholds.severe}`
            : thresholds;
    }

    // Format experience
    let experienceText = '';
    if (Array.isArray(framework.experience)) {
        experienceText = framework.experience.map(exp =>
            typeof exp === 'object' ? `${exp.name} +${exp.value}` : exp
        ).join(', ');
    }

    // Calculate total HP
    const totalHP = segments.reduce((sum, seg) => sum + (seg.hp || 0), 0);

    let html = `
        <div class="adversary-detail colossus-detail">
            <div class="adversary-header">
                <h1>${escapeHtml(framework.name)}</h1>
                <div class="location-type">${tierCategory}</div>
                ${phaseSelector}
            </div>

            <!-- Framework Stat Block -->
            <div class="stat-block" style="border-color: var(--danger-red);">
                <div class="description-block">${escapeHtml(framework.description)}</div>

                ${framework.motives ? `<p class="stat-line"><strong>Motives:</strong> ${escapeHtml(framework.motives)}</p>` : ''}
                ${framework.size ? `<p class="stat-line"><strong>Size:</strong> ${escapeHtml(framework.size)}</p>` : ''}

                <div class="stat-grid">
                    <div class="stat-item">
                        <strong>Thresholds</strong>
                        <span>${thresholdsText}</span>
                    </div>
                    <div class="stat-item">
                        <strong>Stress</strong>
                        <span>${framework.stress}</span>
                    </div>
                    <div class="stat-item">
                        <strong>Total HP</strong>
                        <span>${totalHP}</span>
                    </div>
                    <div class="stat-item">
                        <strong>Segments</strong>
                        <span>${segments.length}</span>
                    </div>
                </div>

                <p class="stat-line"><strong>Experience:</strong> ${escapeHtml(experienceText)}</p>

                <!-- Framework Features -->
                <h3 style="margin-top: 1rem; margin-bottom: 0.5rem; border-top: 0.1rem solid var(--danger-red); padding-top: 0.5rem;">Framework Features</h3>
                ${features.map(f => renderFeature(f)).join('')}
            </div>

            <!-- Adjacency Map -->
            ${adjacency ? renderAdjacency(adjacency, segments, framework.name) : ''}

            <!-- Segments -->
            <h2 style="color: var(--accent-amber); margin-top: 2rem; border-bottom: 0.15rem solid var(--danger-red);">Segments</h2>
            ${segments.map(seg => renderSegment(seg)).join('')}

            <!-- Lore -->
            ${(loreDoc ? loreDoc.lore : framework.lore) ? `
                <div class="lore-block" style="margin-top: 1.5rem;">
                    ${escapeHtml(loreDoc ? loreDoc.lore : framework.lore)}
                </div>
            ` : ''}
        </div>
    `;

    container.innerHTML = html;
}

function segmentAnchor(name) {
    return 'seg-' + String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Adjacency entries may carry a note, e.g. "Head (one-way to Head via Mist Harness)".
// Returns undirected/directed edges between segments that are on the page.
function parseAdjacencyEdges(adjacency, names) {
    const edges = new Map(); // "a|b" (sorted) -> { a, b, ab, ba, plain }
    for (const [from, list] of Object.entries(adjacency)) {
        if (!names.has(from) || !Array.isArray(list)) continue;
        for (const entry of list) {
            const m = String(entry).match(/^(.*?)\s*\((.*)\)\s*$/);
            const to = (m ? m[1] : String(entry)).trim();
            const note = m ? m[2] : '';
            if (!names.has(to) || to === from) continue;
            const [a, b] = [from, to].sort();
            const e = edges.get(`${a}|${b}`) || { a, b, ab: false, ba: false, plain: false };
            const forward = from === a; // from→to is a→b
            if (/one-way to/i.test(note)) forward ? (e.ab = true) : (e.ba = true);
            else if (/one-way from/i.test(note)) forward ? (e.ba = true) : (e.ab = true);
            else e.plain = true;
            edges.set(`${a}|${b}`, e);
        }
    }
    return [...edges.values()].map(e => {
        if (e.plain || (e.ab && e.ba)) return { from: e.a, to: e.b, oneWay: false };
        return e.ab ? { from: e.a, to: e.b, oneWay: true } : { from: e.b, to: e.a, oneWay: true };
    });
}

// Grid positions [col, row] (row 0 on top): from each segment's `map_position` if any
// segment has one, otherwise a layered layout grown from the best-connected segment.
function layoutSegments(segments, edges) {
    const names = segments.map(s => s.name);
    const pos = {};
    const placed = segments.filter(s => Array.isArray(s.map_position) && s.map_position.length === 2);
    if (placed.length) {
        placed.forEach(s => { pos[s.name] = [Number(s.map_position[0]), Number(s.map_position[1])]; });
        const maxRow = Math.max(...placed.map(s => pos[s.name][1]));
        names.filter(n => !pos[n]).forEach((n, i) => { pos[n] = [i, maxRow + 1]; });
        return pos;
    }

    const neighbors = Object.fromEntries(names.map(n => [n, []]));
    edges.forEach(e => { neighbors[e.from].push(e.to); neighbors[e.to].push(e.from); });
    const seen = new Set();
    let offset = 0;
    while (seen.size < names.length) {
        const rest = names.filter(n => !seen.has(n));
        const root = rest.reduce((best, n) => neighbors[n].length > neighbors[best].length ? n : best, rest[0]);
        const rows = [[root]];
        seen.add(root);
        while (true) {
            const next = [];
            for (const n of rows[rows.length - 1]) {
                for (const m of neighbors[n]) if (!seen.has(m)) { seen.add(m); next.push(m); }
            }
            if (!next.length) break;
            rows.push(next);
        }
        const width = Math.max(...rows.map(r => r.length));
        rows.forEach((row, r) => row.forEach((n, i) => {
            pos[n] = [offset + i + (width - row.length) / 2, r];
        }));
        offset += width + 0.5;
    }
    return pos;
}

function renderSegmentMap(adjacency, segments, colossusName) {
    const who = escapeHtml(colossusName || 'the colossus');
    const names = segments.map(s => s.name);
    if (names.length < 2) return '';
    const byName = Object.fromEntries(segments.map(s => [s.name, s]));
    const edges = parseAdjacencyEdges(adjacency, new Set(names));
    const pos = layoutSegments(segments, edges);

    const DX = 175, DY = 90, W = 150, H = 50, PAD = 12;
    const cols = names.map(n => pos[n][0]);
    const rows = names.map(n => pos[n][1]);
    const minC = Math.min(...cols), minR = Math.min(...rows);
    const center = n => [PAD + W / 2 + (pos[n][0] - minC) * DX, PAD + H / 2 + (pos[n][1] - minR) * DY];
    const vbW = PAD * 2 + W + (Math.max(...cols) - minC) * DX;
    const vbH = PAD * 2 + H + (Math.max(...rows) - minR) * DY;

    // Point where the line from a node's centre towards (dx, dy) leaves its box
    const border = ([x, y], dx, dy, gap) => {
        const t = Math.min(dx ? (W / 2 + gap) / Math.abs(dx) : Infinity, dy ? (H / 2 + gap) / Math.abs(dy) : Infinity);
        return [x + dx * t, y + dy * t];
    };

    const lines = edges.map(e => {
        const [x1, y1] = center(e.from), [x2, y2] = center(e.to);
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const dx = (x2 - x1) / len, dy = (y2 - y1) / len;
        const [sx, sy] = border([x1, y1], dx, dy, 0);
        const [ex, ey] = border([x2, y2], -dx, -dy, e.oneWay ? 4 : 0);
        return `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" style="stroke: var(--primary-blue); stroke-width: 2.5;${e.oneWay ? ' stroke-dasharray: 6 4;' : ''}"${e.oneWay ? ' marker-end="url(#seg-arrow)"' : ''}/>`;
    }).join('');

    const nodes = names.map(n => {
        const seg = byName[n];
        const [x, y] = center(n);
        const role = defeatRole(seg);
        const stats = [seg.difficulty !== undefined ? `Diff ${seg.difficulty}` : '', seg.hp !== undefined ? `HP ${seg.hp}` : ''].filter(Boolean).join(' · ');
        const tag = role ? `<tspan style="fill: var(--danger-red); font-weight: 700; opacity: 1;">${role === 'fatal' ? 'FATAL' : 'CHAIN'}</tspan>${stats ? ' · ' : ''}` : '';
        const tip = role === 'fatal' ? ` (Fatal: if this segment is destroyed, ${who} is defeated)`
            : role === 'chain' ? ` (Chain: once every Chain segment is destroyed, ${who} is defeated)` : '';
        return `
            <a href="#${segmentAnchor(n)}" class="seg-map-node">
                <title>${escapeHtml(n)}${tip}</title>
                <rect x="${x - W / 2}" y="${y - H / 2}" width="${W}" height="${H}" rx="6"
                      style="fill: ${role === 'fatal' ? 'rgba(196, 69, 54, 0.25)' : 'rgba(0, 0, 0, 0.35)'}; stroke: ${role ? 'var(--danger-red)' : 'var(--accent-amber)'}; stroke-width: 2;${role === 'chain' ? ' stroke-dasharray: 7 4;' : ''}"/>
                <text x="${x}" y="${y - (stats || tag ? 4 : -5)}" text-anchor="middle" style="fill: var(--accent-amber); font-size: 14px; font-weight: 700;">${escapeHtml(n)}</text>
                ${stats || tag ? `<text x="${x}" y="${y + 15}" text-anchor="middle" style="fill: currentColor; font-size: 11px;">${tag}<tspan style="opacity: 0.8;">${stats}</tspan></text>` : ''}
            </a>`;
    }).join('');

    const hasOneWay = edges.some(e => e.oneWay);
    const roles = new Set(segments.map(defeatRole));
    const legend = [
        'Click a segment to jump to it.',
        roles.has('fatal') ? `<span style="color: var(--danger-red); font-weight: 700;">FATAL</span>: if this segment is destroyed, ${who} is defeated.` : '',
        roles.has('chain') ? `<span style="color: var(--danger-red); font-weight: 700;">CHAIN</span> (dashed red border): once every Chain segment is destroyed, ${who} is defeated.` : '',
        hasOneWay ? 'Dashed arrow: one-way link.' : '',
    ].filter(Boolean).join('<br>');
    return `
        <svg class="seg-map" viewBox="0 0 ${vbW} ${vbH}" style="display: block; width: 100%; max-width: ${vbW}px; margin: 0.5rem auto 0.75rem;" role="img" aria-label="Segment map">
            <defs>
                <marker id="seg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0,0 L10,5 L0,10 z" style="fill: var(--primary-blue);"/>
                </marker>
            </defs>
            ${lines}
            ${nodes}
        </svg>
        <p style="font-size: 0.8rem; opacity: 0.75; text-align: center; margin: 0 0 0.75rem;">
            ${legend}
        </p>`;
}

// 'fatal' / 'chain' / null: how destroying this segment counts toward defeating the colossus
function defeatRole(seg) {
    const names = (seg.features || []).map(f => String(f.name || ''));
    if (names.includes('Fatal')) return 'fatal';
    if (names.some(n => /^Chain\b/.test(n))) return 'chain';
    return null;
}

function renderAdjacency(adjacency, segments = []) {
    let html = `
        <div style="background: rgba(17, 68, 102, 0.15); border: 0.15rem solid var(--primary-blue); border-radius: 0.2rem; padding: 1rem; margin: 1rem 0;">
            <h3 style="margin-top: 0; color: var(--primary-blue);">Segment Map</h3>
            ${renderSegmentMap(adjacency, segments)}
    `;

    for (const [segment, neighbors] of Object.entries(adjacency)) {
        const neighborText = neighbors.map(n => escapeHtml(n)).join(', ');
        html += `
            <div style="font-size: 0.9rem; margin: 0.4rem 0; display: flex; gap: 0.5rem;">
                <strong style="color: var(--accent-amber); min-width: 120px;">${escapeHtml(segment)}</strong>
                <span style="color: var(--primary-blue);">&rarr;</span>
                <span>${neighborText}</span>
            </div>
        `;
    }

    html += `</div>`;
    return html;
}

function renderSegment(seg) {
    let adjacentText = '';
    if (seg.adjacent_segments) {
        adjacentText = seg.adjacent_segments.map(s => escapeHtml(s)).join(', ');
    }

    // Check for Fatal feature
    const isFatal = seg.features && seg.features.some(f => f.name === 'Fatal');

    const borderColor = isFatal ? 'var(--danger-red)' : 'rgba(196, 69, 54, 0.4)';
    const bgColor = isFatal ? 'rgba(196, 69, 54, 0.12)' : 'rgba(196, 69, 54, 0.05)';

    let html = `
        <div id="${segmentAnchor(seg.name)}" style="background: ${bgColor}; border: 0.15rem solid ${borderColor}; border-radius: 0.2rem; padding: 1rem; margin: 0.75rem 0; scroll-margin-top: 1rem;">
            <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 0.5rem;">
                <h3 style="margin: 0; color: var(--accent-amber); font-size: 1.1rem;">${escapeHtml(seg.name)}</h3>
                ${isFatal ? '<span style="background: var(--danger-red); color: white; padding: 0.15rem 0.5rem; border-radius: 0.15rem; font-size: 0.75rem; font-weight: 700; text-transform: uppercase;">Fatal</span>'
                    : defeatRole(seg) === 'chain' ? '<span style="border: 0.1rem dashed var(--danger-red); color: var(--danger-red); padding: 0.1rem 0.45rem; border-radius: 0.15rem; font-size: 0.75rem; font-weight: 700; text-transform: uppercase;">Chain</span>' : ''}
            </div>

            <div class="stat-grid" style="grid-template-columns: repeat(3, 1fr);">
                <div class="stat-item">
                    <strong>Difficulty</strong>
                    <span>${seg.difficulty}</span>
                </div>
                <div class="stat-item">
                    <strong>HP</strong>
                    <span>${seg.hp}</span>
                </div>
                <div class="stat-item">
                    <strong>Adjacent</strong>
                    <span style="font-size: 0.8rem;">${adjacentText || 'None'}</span>
                </div>
            </div>
    `;

    // Segment attack
    if (seg.attack) {
        html += `
            <div class="attack-box">
                <strong>ATK ${escapeHtml(seg.attack.bonus)} ${escapeHtml(seg.attack.name)}:</strong>
                ${escapeHtml(seg.attack.range)} &mdash; ${escapeHtml(seg.attack.damage)}
            </div>
        `;
    }

    // Segment features
    if (seg.features) {
        html += `<div style="margin-top: 0.5rem;">`;
        seg.features.forEach(f => {
            html += renderFeature(f);
        });
        html += `</div>`;
    }

    html += `</div>`;
    return html;
}

function renderFeature(f) {
    let costText = '';
    if (f.cost) costText = ` (${escapeHtml(f.cost)})`;
    if (f.uses) costText += ` [Uses: ${f.uses}]`;

    return `
        <div style="margin: 0.75rem 0;">
            <div class="feature-header">
                <strong style="color: var(--accent-amber); text-transform: uppercase; font-size: 0.9rem;">${escapeHtml(f.name)}${costText}</strong>
                <span class="feature-type ${escapeHtml(f.type.toLowerCase().replace(/\s+/g, '-'))}">${escapeHtml(f.type)}</span>
            </div>
            <p style="margin: 0.25rem 0; font-size: 0.9rem;">${escapeHtml(f.description)}</p>
        </div>
    `;
}

function displayError(message) {
    const container = document.getElementById('adversary-content');
    container.innerHTML = `
        <div class="loading">
            <h2>Error</h2>
            <p>${message}</p>
            <p><a href="siege.html">&larr; Return to Siege</a></p>
        </div>
    `;
}
