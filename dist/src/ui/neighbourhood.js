"use strict";
// The browser keeps navigation separate from SQL/workspace state. A snapshot
// holds the caller's camera, never a detached diagram or a copy of the model.
function createEstateBrowser(view, overview, capture, draw, releaseFind) {
    let index = null;
    let cursor = null;
    let slice = null;
    let history = [];
    let search = null;
    const start = document.createElement('div');
    start.className = 'estate estate-start';
    const bar = document.createElement('div');
    bar.className = 'neighbourhood';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Explore neighbourhood');
    view.prepend(start, bar);
    function button(label, act) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.className = 'btn';
        b.onclick = () => { if (cursor)
            act(); };
        bar.append(b);
        return b;
    }
    function select(label) {
        const el = document.createElement('select');
        el.setAttribute('aria-label', label);
        bar.append(el);
        return el;
    }
    function snapshot() { return { cursor, camera: capture() }; }
    function go(next) {
        if (search)
            releaseFind();
        search = null;
        history.push(snapshot());
        show(next);
    }
    button('Overview', () => {
        if (search)
            releaseFind();
        history = [];
        search = null;
        show(null);
    });
    button('Back', () => {
        if (search)
            releaseFind();
        const previous = search || history.pop();
        search = null;
        show((previous === null || previous === void 0 ? void 0 : previous.cursor) || null, previous === null || previous === void 0 ? void 0 : previous.camera);
    });
    const trail = select('Pinned trail · choose a step');
    trail.onchange = () => { if (cursor)
        go(Object.assign(Object.assign({}, cursor), { position: trail.selectedIndex, page: 0 })); };
    const filter = select('Relationship and direction');
    filter.onchange = () => { if (cursor)
        go(Object.assign(Object.assign({}, cursor), { filter: filter.value, page: 0 })); };
    const prev = button('Previous', () => go(Object.assign(Object.assign({}, cursor), { page: cursor.page - 1 })));
    const page = document.createElement('span');
    bar.append(page);
    const next = button('Next', () => go(Object.assign(Object.assign({}, cursor), { page: cursor.page + 1 })));
    const peers = select('Neighbour to follow');
    const follow = button('Pin & follow', () => {
        const peer = slice.peers[peers.selectedIndex];
        const steps = cursor.trail.slice(0, cursor.position + 1);
        steps.push({ id: peer.id, via: peer.edge });
        go(Object.assign(Object.assign({}, estateCursor(peer.id)), { trail: steps, position: steps.length - 1 }));
    });
    const summary = document.createElement('div');
    summary.setAttribute('role', 'status');
    bar.append(summary);
    const inverse = { reads: 'Read by', writes: 'Written by', calls: 'Called by', references: 'Referenced by' };
    function role(key) {
        return key.startsWith('-') ? inverse[key.slice(1)] : key[0].toUpperCase() + key.slice(1);
    }
    function show(state, camera) {
        var _a;
        const moveFocus = bar.contains(document.activeElement) || start.contains(document.activeElement);
        cursor = state;
        slice = state ? index.project(state) : null;
        start.hidden = !!slice;
        bar.hidden = !slice;
        view.classList.toggle('estate-grouped', !slice);
        if (slice) {
            const { anchor, pages, scope, start: first, end } = slice;
            trail.replaceChildren(...state.trail.map(({ id }, i) => new Option((i + 1) + '. ' + index.names.get(id), String(i))));
            trail.selectedIndex = state.position;
            trail.title = 'Anchor · ' + index.names.get(anchor);
            filter.value = state.filter;
            prev.disabled = state.page === 0;
            next.disabled = state.page === pages - 1;
            page.textContent = (state.page + 1) + ' / ' + pages;
            peers.replaceChildren(...slice.peers.map(({ id, edge, direction }) => new Option(index.names.get(id) + ' · ' + role(direction) + ' #' + (edge + 1), String(edge))));
            peers.disabled = follow.disabled = !slice.peers.length;
            const count = new Set(slice.peers.map(peer => peer.id).filter(id => id !== anchor)).size;
            summary.textContent = count + '/' + slice.neighbours + ' neighbours · ' + slice.peers.length + '/' + slice.links +
                ' matching links · ' + scope + (state.trail.length > 1 ?
                ' · Trail ' + (first + 1) + '–' + end + ' of ' + state.trail.length : '');
        }
        draw(slice, camera);
        if (moveFocus) {
            if (!slice) {
                const current = start.querySelector('.estate-order-list [aria-current],select');
                (_a = (current || start.querySelector('button'))) === null || _a === void 0 ? void 0 : _a.focus();
            }
            else if (!bar.contains(document.activeElement) || document.activeElement.matches(':disabled'))
                trail.focus();
        }
    }
    function reset() {
        index = cursor = slice = search = null;
        history = [];
        start.replaceChildren();
        start.hidden = bar.hidden = true;
        view.classList.remove('estate-grouped');
        for (const el of [peers, filter, trail])
            el.replaceChildren();
    }
    reset();
    return {
        reset,
        release() { search = null; },
        get active() { return !!index; },
        get scope() { return slice === null || slice === void 0 ? void 0 : slice.scope; },
        get trail() { return (slice === null || slice === void 0 ? void 0 : slice.trailEdges.size) ? slice : null; },
        open(model) {
            index = model;
            filter.add(new Option('All directions', ''));
            for (const key of [...model.roles].sort()) {
                for (const dir of [key, '-' + key])
                    filter.add(new Option(role(dir), dir));
            }
            overview.inline(start);
            show(null);
        },
        reveal(id, find = false) {
            if (!(index === null || index === void 0 ? void 0 : index.names.has(id)))
                return;
            if (find) {
                if (!search)
                    search = snapshot();
                show(estateCursor(id));
            }
            else
                go(estateCursor(id));
        },
        restore() {
            if (!search)
                return false;
            const previous = search;
            search = null;
            show(previous.cursor, previous.camera);
            return true;
        }
    };
}
//# sourceMappingURL=neighbourhood.js.map