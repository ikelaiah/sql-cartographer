"use strict";
function diagramFindParts(text) {
    // Split on unquoted dots only. Never compile user input as a pattern.
    const parts = [];
    let part = '', close = '';
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (close && ch === close) {
            if (text[i + 1] === close) {
                part += ch;
                i++;
            }
            else
                close = '';
        }
        else if (!close && !part.trim() && ['[', '"', '`'].includes(ch)) {
            close = ch === '[' ? ']' : ch;
        }
        else if (!close && ch === '.') {
            parts.push(part.trim());
            part = '';
        }
        else
            part += ch;
    }
    parts.push(part.trim());
    return parts;
}
function diagramFindIndex(items) {
    const rows = items.map((item, position) => {
        var _a;
        return ({
            item, position,
            parts: (item.parts || diagramFindParts(item.name)).map(p => p.toUpperCase()),
            label: ((_a = item.label) === null || _a === void 0 ? void 0 : _a.toUpperCase()) || ''
        });
    }).sort((a, b) => {
        for (const field of ['kind', 'name', 'owner']) {
            if (a.item[field] !== b.item[field])
                return a.item[field] < b.item[field] ? -1 : 1;
        }
        return a.position - b.position;
    });
    return (query) => {
        const literal = query.trim().toUpperCase();
        const path = diagramFindParts(literal);
        const needle = path.pop();
        if (!needle || path.some(p => !p))
            return [];
        const ranked = [[], [], [], []];
        for (const { item, parts, label } of rows) {
            const end = parts.length - 1, offset = end - path.length;
            const leaf = parts[end];
            const qualified = offset >= 0 && path.every((p, i) => p === parts[offset + i]);
            if (qualified && leaf === needle)
                ranked[path.length && offset === 0 ? 0 : 1].push(item);
            else if (qualified && leaf.startsWith(needle))
                ranked[2].push(item);
            else if ((qualified && leaf.includes(needle)) || label.includes(literal) ||
                (!path.length && item.kind !== 'column' && parts.some(p => p.includes(needle))))
                ranked[3].push(item);
        }
        return ranked[0].concat(ranked[1], ranked[2], ranked[3]);
    };
}
function createDiagramFind(prefix, options) {
    const input = document.getElementById(prefix + '-find');
    const host = input.closest('.diagram-find');
    const count = document.getElementById(prefix + '-find-count');
    const panel = host.querySelector('.find-panel');
    const scope = panel.querySelector('strong');
    const list = panel.querySelector('ol');
    const controls = host.querySelector('.find-controls');
    const [prev, next, back, clear] = Array.from(controls.querySelectorAll('button'));
    const pageSize = 25;
    let lookup = diagramFindIndex([]), matches = [];
    let current = -1, revision = 0, unavailable = '', summary = '';
    function open(show) {
        panel.hidden = !show || !matches.length;
    }
    function renderPage(index) {
        const page = Math.floor(Math.max(0, index) / pageSize);
        const ticket = revision;
        list.replaceChildren();
        list.start = page * pageSize + 1;
        matches.slice(page * pageSize, (page + 1) * pageSize).forEach((item, i) => {
            const position = page * pageSize + i;
            const li = document.createElement('li'), button = document.createElement('button');
            button.type = 'button';
            button.textContent = [item.kind, item.name, item.owner].filter(Boolean).join(' · ');
            button.tabIndex = position === Math.max(0, index) ? 0 : -1;
            if (position === current)
                button.setAttribute('aria-current', 'true');
            button.onclick = () => { if (ticket === revision)
                select(position); };
            button.onkeydown = event => {
                if (ticket !== revision || !['ArrowDown', 'ArrowUp'].includes(event.key))
                    return;
                event.preventDefault();
                focusRow(position + (event.key === 'ArrowDown' ? 1 : -1));
            };
            li.append(button);
            list.append(li);
        });
        panel.scrollTop = 0;
    }
    function focusRow(index) {
        index = (index + matches.length) % matches.length;
        renderPage(index);
        open(true);
        list.querySelectorAll('button')[index % pageSize].focus();
    }
    function select(index) {
        if (!matches.length)
            return;
        current = (index + matches.length) % matches.length;
        const item = matches[current];
        count.textContent = (current + 1) + ' / ' + matches.length;
        count.setAttribute('aria-label', [count.textContent, item.name, item.owner, summary].filter(Boolean).join(' · '));
        back.hidden = false;
        open(false);
        if (!host.contains(document.activeElement) || list.contains(document.activeElement)) {
            input.focus({ preventScroll: true });
        }
        options.reveal(item.value);
    }
    function update(show) {
        revision++;
        current = -1;
        const query = input.value.trim();
        matches = query && !unavailable ? lookup(query) : [];
        const values = matches.map(m => m.value);
        options.mark(values);
        summary = options.summary && matches.length ? options.summary(values) :
            matches.length + (matches.length === 1 ? ' match' : ' matches');
        count.removeAttribute('aria-label');
        count.textContent = query ? unavailable || summary : '';
        prev.disabled = next.disabled = !matches.length;
        controls.hidden = !query && back.hidden;
        renderPage(0);
        open(show);
    }
    function restore() {
        if (!back.hidden)
            options.restore();
        back.hidden = true;
        input.focus({ preventScroll: true });
    }
    function reset() {
        restore();
        input.value = '';
        update(false);
    }
    prev.onclick = () => select(current < 0 ? -1 : current - 1);
    next.onclick = () => select(current + 1);
    clear.onclick = reset;
    back.onclick = () => { restore(); update(false); };
    input.oninput = () => {
        if (!back.hidden)
            restore();
        update(true);
    };
    input.onclick = () => { renderPage(current); open(true); };
    input.onfocus = () => { if (current < 0)
        open(true); };
    input.onkeydown = event => {
        if (!matches.length || event.isComposing)
            return;
        if (event.key === 'Enter') {
            event.preventDefault();
            (event.shiftKey ? prev : next).click();
        }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            focusRow(current < 0 ? (event.key === 'ArrowDown' ? 0 : -1) : current);
        }
    };
    host.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            reset();
        }
    });
    host.addEventListener('focusout', event => {
        if (!host.contains(event.relatedTarget))
            open(false);
    });
    return {
        set(items, description, message = '') {
            scope.textContent = description;
            input.title = description;
            back.hidden = true;
            unavailable = message;
            lookup = diagramFindIndex(items);
            update(document.activeElement === input);
        },
        repaint() { options.mark(matches.map(item => item.value)); },
        release() { back.hidden = true; controls.hidden = !input.value.trim(); },
        back: () => { if (!back.hidden)
            back.click(); }
    };
}
//# sourceMappingURL=diagram-find.js.map