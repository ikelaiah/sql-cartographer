"use strict";
/* The overview owns only its navigation. It never filters the underlying
   graph or mutates the current diagram selection until an explicit reveal. */
function createEstateView() {
    const launch = document.getElementById('btn-estate');
    function element(tag, cls = '', text = '') {
        const node = document.createElement(tag);
        node.className = cls;
        node.textContent = text;
        return node;
    }
    function button(text, action, cls = 'btn') {
        const control = element('button', cls, text);
        control.type = 'button';
        control.onclick = action;
        return control;
    }
    const dialog = element('dialog', 'estate');
    dialog.id = 'estate-dialog';
    dialog.setAttribute('aria-labelledby', 'estate-title');
    document.body.append(dialog);
    dialog.onclose = () => { if (!dialog.open)
        dialog.replaceChildren(); };
    let source = null;
    function invalidate() {
        source = null;
        launch.disabled = true;
        launch.onclick = null;
        if (dialog.open)
            dialog.close();
        dialog.replaceChildren();
    }
    function enable(load) {
        source = load;
        launch.disabled = false;
        launch.onclick = () => {
            const input = load();
            if (!input)
                return;
            render(input);
            dialog.showModal();
        };
    }
    function render(input, host = dialog) {
        const inline = host !== dialog;
        const prefix = inline ? 'estate-start-' : 'estate-';
        const index = indexEstate(input.model);
        const ddl = !!input.declaration;
        const title = element('h2', '', 'Estate overview');
        title.id = prefix + 'title';
        const header = element('header', 'estate-header');
        const caption = element('div');
        caption.append(title, element('p', '', input.scope));
        header.append(caption);
        if (inline)
            caption.append(element('p', '', 'Choose an object and select Show in diagram to explore its neighbours.'));
        else
            header.append(button('Close', () => dialog.close()));
        const totals = element('div', 'estate-totals');
        function metric(label, value) {
            const box = element('div');
            box.append(element('b', '', String(value)), element('span', '', label));
            totals.append(box);
        }
        metric('Objects', index.members.length);
        metric('Components', index.components);
        metric('Confirmed links', index.confirmed);
        if (ddl)
            metric('FK declarations', index.declarations);
        metric('Unverified', index.uncertain);
        const controls = element('div', 'estate-controls');
        const groupBy = element('select');
        groupBy.id = prefix + 'grouping';
        for (const [value, label] of [['schema', 'Schema'], ['database', 'Database'], ['component', 'Component']]) {
            groupBy.add(new Option(label, value));
        }
        const grouping = element('label', '', 'Group by ');
        grouping.append(groupBy);
        const search = element('input');
        search.type = 'search';
        search.id = prefix + 'search';
        search.placeholder = 'Find across groups';
        search.setAttribute('aria-label', 'Find objects across all groups');
        const check = element('input');
        check.type = 'checkbox';
        const review = element('label', '', 'Unverified only');
        review.prepend(check);
        const count = element('span', 'estate-count');
        count.setAttribute('role', 'status');
        controls.append(grouping, search, review, count);
        const columns = element('div', 'estate-columns');
        const groups = element('section', 'estate-groups'), objects = element('section', 'estate-objects');
        const details = element('section', 'estate-details');
        columns.append(groups, objects, details);
        const note = element('p', 'estate-note', ddl ?
            'References run from child to parent. Only exact, complete diagram links connect groups. Declaration totals include unverified keys.' :
            'Reads, writes and calls run from actor to target. Only supplied definitions in the current graph form components.');
        host.replaceChildren(header, totals, controls, columns, note);
        const pageSize = 20;
        const quantity = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
        let groupingIndex = index.groupBy('schema');
        let active = index.byId.get(input.selectedId) || index.members[0];
        const lookup = diagramFindIndex(index.members.map(member => ({
            value: member, kind: member.kind, name: member.name, parts: member.parts, owner: member.origin || ''
        })));
        let matches = [];
        let buckets = new Map();
        let visible = [];
        const pending = new Set(input.model.links.filter(l => !l.to).map(l => l.from));
        function page(target, items, start, row) {
            function draw(offset, focus) {
                var _a, _b;
                const list = element('div', 'estate-list');
                for (const item of items.slice(offset, offset + pageSize))
                    list.append(row(item));
                (_a = target.querySelector('.estate-list')) === null || _a === void 0 ? void 0 : _a.remove();
                target.append(list);
                if (items.length > pageSize) {
                    const nav = element('div', 'estate-pager');
                    const previous = button('Previous', () => draw(offset - pageSize, true));
                    const next = button('Next', () => draw(offset + pageSize, true));
                    previous.disabled = offset === 0;
                    next.disabled = offset + pageSize >= items.length;
                    nav.append(previous, element('span', '', offset + 1 + '–' + Math.min(offset + pageSize, items.length) + ' of ' + items.length), next);
                    list.append(nav);
                }
                if (focus)
                    (_b = list.querySelector('button')) === null || _b === void 0 ? void 0 : _b.focus();
            }
            draw(Math.floor(start / pageSize) * pageSize, false);
        }
        function showMember(member) {
            const links = index.incident.get(member.id);
            const confirmed = links.filter(link => link.to);
            const counts = [quantity(index.neighbours.get(member.id).size, 'neighbour'),
                quantity(confirmed.length, 'link')];
            if (ddl)
                counts.push(quantity(links.reduce((n, l) => n + l.declarations.length, 0), 'declaration'));
            counts.push((links.length - confirmed.length) + ' unverified');
            const label = element('h3', '', member.name);
            label.tabIndex = -1;
            details.replaceChildren(label, element('p', '', [member.kind, member.origin].filter(Boolean).join(' · ')), element('p', 'estate-facts', counts.join(' · ')));
            details.append(button('Show in diagram', () => {
                dialog.close();
                input.reveal(member.id);
            }));
            if (!links.length)
                details.append(element('p', '', 'No relationships in this input.'));
            const inverse = { references: 'Referenced by', reads: 'Read by', writes: 'Written by', calls: 'Called by' };
            page(details, links, 0, link => {
                var _a;
                const line = element('article');
                const out = member.id === link.from;
                const other = index.byId.get(out ? link.to : link.from);
                const role = out ? link.role[0].toUpperCase() + link.role.slice(1) : inverse[link.role];
                line.append(element('strong', '', role));
                if (other && other !== member) {
                    line.append(button(other.name, () => {
                        search.value = '';
                        check.checked = false;
                        active = other;
                        filter();
                        details.querySelector('h3').focus();
                    }, 'estate-follow'));
                }
                else
                    line.append(element('span', '', other ? 'Self · ' + member.name : link.target));
                if (link.issue)
                    line.append(element('p', 'estate-warning', 'Unverified · ' + link.issue));
                if (link.pairs)
                    line.append(element('p', 'estate-pairs', link.pairs.join(', ')));
                if ((_a = link.uses) === null || _a === void 0 ? void 0 : _a.length) {
                    const uses = element('div', 'estate-uses');
                    link.uses.forEach((span, i) => {
                        uses.append(button('View SQL' + (link.uses.length > 1 ? ' ' + (i + 1) : ''), () => {
                            dialog.close();
                            input.statement(link.from, span);
                        }));
                    });
                    line.append(uses);
                }
                for (const key of link.declarations) {
                    const source = button('View SQL · ' + (key.name || 'FK at ' + key.span.start), () => {
                        dialog.close();
                        input.declaration(key.span);
                    });
                    line.append(source);
                }
                return line;
            });
        }
        function draw() {
            const selected = active && groupingIndex.membership.get(active.id);
            count.textContent = matches.length + ' of ' + index.members.length + ' objects · ' +
                quantity(groupingIndex.bridges, 'cross-group link') + ' in scope';
            groups.replaceChildren(element('h3', '', 'Groups · ' + visible.length));
            objects.replaceChildren(element('h3', '', 'Objects'));
            details.replaceChildren();
            if (!selected) {
                groups.append(element('p', '', index.members.length ? 'No matching objects' : 'No supplied definitions'));
                return;
            }
            page(groups, visible, visible.indexOf(selected), group => {
                const row = button(group.name, () => {
                    var _a;
                    active = buckets.get(group)[0];
                    draw();
                    (_a = groups.querySelector('[aria-current]')) === null || _a === void 0 ? void 0 : _a.focus();
                }, 'estate-row');
                if (selected === group)
                    row.setAttribute('aria-current', 'true');
                row.append(element('small', '', quantity(group.ids.length, 'object') + ' · ' + group.inside + ' internal'), element('small', '', group.outgoing + ' out · ' + group.incoming + ' in · ' + group.uncertain + ' unverified'));
                return row;
            });
            const members = buckets.get(selected);
            page(objects, members, members.indexOf(active), member => {
                const row = button(member.name, () => {
                    var _a;
                    active = member;
                    draw();
                    (_a = objects.querySelector('[aria-current]')) === null || _a === void 0 ? void 0 : _a.focus();
                }, 'estate-row');
                if (member === active)
                    row.setAttribute('aria-current', 'true');
                row.append(element('small', '', [member.kind, member.origin, pending.has(member.id) ? 'Unverified' : ''].filter(Boolean).join(' · ')));
                return row;
            });
            showMember(active);
        }
        function filter() {
            const query = search.value.trim();
            matches = query ? lookup(query).map(hit => hit.value) : index.members;
            if (check.checked)
                matches = matches.filter(member => pending.has(member.id));
            if (!matches.includes(active))
                active = matches[0];
            buckets = new Map();
            for (const member of matches) {
                const group = groupingIndex.membership.get(member.id);
                if (!buckets.has(group))
                    buckets.set(group, []);
                buckets.get(group).push(member);
            }
            visible = groupingIndex.groups.filter(group => buckets.has(group));
            draw();
        }
        groupBy.onchange = () => {
            groupingIndex = index.groupBy(groupBy.value);
            filter();
        };
        search.oninput = () => {
            // Clearing a search broadens membership without losing the inspected object.
            if (search.value.trim())
                active = null;
            filter();
        };
        check.onchange = filter;
        filter();
    }
    invalidate();
    return { enable, invalidate, inline(host) { if (source)
            render(source(), host); } };
}
//# sourceMappingURL=estate-view.js.map