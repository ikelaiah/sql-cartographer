"use strict";
function showJoinExample(dialog, search, expectation, dialect, pasted) {
    var content = dialog.querySelector('#example-content');
    var progress = document.createElement('p');
    progress.setAttribute('role', 'status');
    content.replaceChildren(progress);
    dialog.dataset.pasted = String(!!pasted);
    dialog.showModal();
    function advance() {
        // Closing or replacing the dialog abandons the current iterator.
        if (!dialog.open || !content.contains(progress) || pasted && !pasted.valid())
            return;
        var step = search.next();
        if (step.done) {
            renderJoinExample(content, step.value, expectation, dialect, !!pasted);
            if (pasted) {
                const links = document.createElement('div');
                links.className = 'example-evidence';
                for (const item of pasted.links) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'btn';
                    button.textContent = item.label;
                    button.onclick = function () {
                        if (!dialog.open || !content.contains(button) || !pasted.valid())
                            return;
                        dialog.close();
                        item.inspect();
                    };
                    links.appendChild(button);
                }
                content.appendChild(links);
            }
            return;
        }
        progress.textContent = 'Checked ' + step.value + ' synthetic patterns. Close to cancel.';
        // Search progress must not depend on paint frames in a hidden tab.
        setTimeout(advance, 0);
    }
    advance();
}
/* Each rendered row carries the source parent ordinal. A missing parent
   is described beside the tables and never inserted into the result. */
function renderJoinExample(content, model, expectation, dialect, pasted = false) {
    content.replaceChildren();
    function add(parent, tag, text = '') {
        var el = document.createElement(tag);
        el.textContent = text;
        parent.appendChild(el);
        return el;
    }
    var profile = { tsql: 'T-SQL', db2: 'DB2', postgres: 'PostgreSQL', sqlite: 'SQLite' }[dialect];
    add(content, 'p', 'Simulated on synthetic rows · ' + profile + (pasted ? ' pasted query' : ' builder') + ' · No SQL executed').className = 'example-label';
    if (!model.fixture) {
        add(content, 'p', model.message);
        return;
    }
    var base = model.tables[0];
    var key = base.entity.name + '.' + base.entity.columns[base.primary].name;
    var summary = add(content, 'div');
    summary.className = 'example-summary';
    add(summary, 'strong', (expectation === 'exactly' ? 'Exactly one row per ' : 'At most one row per ') + key);
    var controls = add(summary, 'div');
    var stage = add(content, 'div');
    var modes = [];
    function render(fixture) {
        stage.replaceChildren();
        var parents = fixture.inputs[0];
        var represented = fixture.counts.filter(function (n) { return n > 0; }).length;
        function number(n) { return n.toLocaleString('en-US'); }
        var metrics = add(stage, 'div');
        metrics.className = 'example-metrics';
        function metric(label, before, after) {
            var box = add(metrics, 'div');
            add(box, 'span', label);
            add(box, 'strong', number(before) + ' → ' + number(after));
        }
        metric('Rows', parents.length, fixture.output.length);
        metric('Base keys represented', parents.length, represented);
        model.projection.forEach(function (p, index) {
            if (p.table !== 0 || p.column === base.primary || typeof parents[0][p.column] !== 'number')
                return;
            var original = parents.reduce(function (sum, row) { return sum + Number(row[p.column]); }, 0);
            var joined = fixture.output.reduce(function (sum, row) { return sum + Number(row[index]); }, 0);
            metric('Sum of ' + p.label, original, joined);
        });
        var missing = fixture.counts.includes(0);
        var repeated = fixture.counts.some(function (n) { return n > 1; });
        var headline = missing && fixture.output.length === parents.length
            ? 'Same row count, different keys. Extra matches hide missing rows.'
            : repeated ? 'A base key appears more than once.' : 'An INNER JOIN removes an unmatched base key.';
        add(stage, 'p', headline).className = 'example-conclusion';
        var sources = add(stage, 'div');
        sources.className = 'example-sources';
        var links = [];
        var detail = add(stage, 'p');
        detail.className = 'example-detail';
        detail.setAttribute('aria-live', 'polite');
        function select(owner) {
            links.forEach(function (link) {
                link.row.classList.toggle('linked', link.owner === owner);
                link.button.setAttribute('aria-pressed', String(link.owner === owner));
            });
            var id = parents[owner][base.primary];
            var factors = model.tables.slice(1).map(function (table, i) {
                var _a;
                var n = fixture.inputs[i + 1].filter(function (row) { return row[table.foreign] === id; }).length;
                return ((_a = table.join) === null || _a === void 0 ? void 0 : _a.toUpperCase()) + ' JOIN ' + table.entity.name + ' on ' + table.entity.columns[table.foreign].name +
                    ' = ' + key + ' · ' + n + ' match' + (n === 1 ? '' : 'es') +
                    (!n && table.join === 'left' ? ' (one NULL-extended row)' : '');
            });
            var count = fixture.counts[owner];
            detail.textContent = key + ' = ' + id + ' → ' + count + ' result ' + (count === 1 ? 'row' : 'rows') +
                (count === 0 ? ' (missing)' : count > 1 ? ' (repeated)' : '') + '. ' + factors.join(' × ') + '.';
        }
        function grid(host, title, columns, rows, owners) {
            var block = add(host, 'section');
            var wrap = add(block, 'div');
            wrap.className = 'example-table';
            var table = add(wrap, 'table');
            add(table, 'caption', title + ' · ' + rows.length);
            var head = add(add(table, 'thead'), 'tr');
            columns.forEach(function (column) { add(head, 'th', column).scope = 'col'; });
            var body = add(table, 'tbody');
            rows.forEach(function (values, index) {
                var _a;
                var row = add(body, 'tr');
                var owner = owners[index];
                var button = add(add(row, 'td'), 'button', String((_a = values[0]) !== null && _a !== void 0 ? _a : 'NULL'));
                button.type = 'button';
                button.setAttribute('aria-label', 'Trace ' + title + ' row ' + (index + 1) + ', ' + columns[0] + ' ' + values[0]);
                values.slice(1).forEach(function (value) { add(row, 'td', String(value !== null && value !== void 0 ? value : 'NULL')); });
                links.push({ row: row, owner: owner, button: button });
                row.onclick = function () { select(owner); };
            });
            if (!rows.length)
                add(block, 'p', 'No rows');
        }
        model.tables.forEach(function (table, i) {
            grid(sources, table.entity.name, table.entity.columns.map(function (c) { return c.name; }), fixture.inputs[i], fixture.inputs[i].map(function (row, index) {
                return i === 0 ? index : parents.findIndex(function (parent) { return parent[base.primary] === row[table.foreign]; });
            }));
        });
        grid(stage, 'Joined records', model.projection.map(function (p) { return p.label; }), fixture.output, fixture.owners);
        select(fixture.counts.findIndex(function (n) { return n > 1 || expectation === 'exactly' && n === 0; }));
        add(stage, 'p', 'Select a row to trace its base key. Totals compare base and joined values, independent of display order.').className = 'example-label';
    }
    if (model.compact && model.compact !== model.fixture) {
        [model.fixture, model.compact].forEach(function (fixture, i) {
            var button = add(controls, 'button', i ? 'Smallest case' : 'Worked example');
            button.className = 'btn';
            button.type = 'button';
            button.setAttribute('aria-pressed', String(i === 0));
            modes.push(button);
            button.onclick = function () {
                modes.forEach(function (item) { item.setAttribute('aria-pressed', String(item === button)); });
                render(fixture);
            };
        });
    }
    render(model.fixture);
    add(content, 'p', 'Model 1 · deterministic search · up to 3 rows per table · ' + model.tried + ' match patterns checked').className = 'example-label';
}
//# sourceMappingURL=join-example-view.js.map