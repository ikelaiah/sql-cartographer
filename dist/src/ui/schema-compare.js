"use strict";
/* Keep both the draft and its confirmation state local to this ERD tab.
   Any input change invalidates pending reads, analysis and evidence links. */
function createSchemaComparison(impact) {
    function get(id) { return document.getElementById('compare-' + id); }
    var dialog = get('dialog');
    var before = get('before'), after = get('after');
    var scope = get('scope'), left = get('left'), right = get('right');
    var file = get('file'), run = get('run');
    var status = get('status'), results = get('results'), evidence = get('evidence');
    var renames = get('renames');
    var decisions = { confirmed: [], rejected: [] };
    var profile = get('profile'), filter = get('filter');
    var oldSchemas = get('left-schemas'), newSchemas = get('right-schemas');
    var oldKeys = get('left-keys'), newKeys = get('right-keys');
    var revision = 0, timer;
    var trigger = null;
    var retry = null;
    var draftName = '', unpaired = false;
    var schema;
    var currentReview, attached;
    var changes = [];
    var handoff = false, listScroll = 0;
    var investigate = get('impact');
    function configureImpact(group, column, key) {
        var item = changes.find(c => c.group === group && c.column === column && c.key === key);
        const proposal = item && currentReview ? comparisonProposal(schema, currentReview, changes, item, revision) : 'Choose a current difference.';
        investigate.onclick = null;
        investigate.disabled = typeof proposal === 'string';
        if (typeof proposal === 'string') {
            get('impact-note').textContent = proposal;
            return;
        }
        get('impact-note').textContent = (proposal.key ? 'Check uniqueness, declared relationships and exact equality joins. ' :
            proposal.numeric ? 'Review numeric capacity, writes and consumer conversions. ' :
                proposal.nullability ? 'Review writes, comparisons and outputs for this nullability change. ' :
                    proposal.reduction ? 'Review the smaller limit in ' + proposal.reduction.unit + ' and any supplied consumers. ' :
                        'Selected change only · Check unchanged consumers against Before. ') +
            (proposal.excluded.length ? proposal.excluded.length + ' other differences excluded.' : '');
        investigate.onclick = function () {
            if (!dialog.open || proposal.revision !== revision || evidence.hidden)
                return;
            attached = undefined;
            get('attached').textContent = '';
            handoff = true;
            dialog.close();
            impact.investigate(schema, proposal, after.value, function (summary) {
                if (!handoff || proposal.revision !== revision)
                    return;
                handoff = false;
                attached = summary;
                if (summary) {
                    var c = summary.counts;
                    const change = summary.nullability || summary.narrowing || summary.numeric;
                    get('attached').textContent = 'Selected change only · ' + summary.changeId + ' · ' +
                        (summary.key ? 'Key evidence ' + summary.key.state + ' · Consumer coverage ' + summary.key.consumerCoverage + ' · ' :
                            change ? (change.attribute === 'Length' ? 'Length reduced · ' + change.after.value + ' ' + change.unit : change.before.value + ' → ' + change.after.value) +
                                ' · Consumer coverage ' + change.consumerCoverage + ' · ' : '') + c.direct + ' direct · ' +
                        c.downstream + ' downstream · ' + c.constraints + ' constraints · ' + c.unknown + ' unknown';
                }
                dialog.showModal();
                returnToList();
                dialog.scrollTop = listScroll;
            });
        };
    }
    function enableExports(review, current) {
        get('share').hidden = false;
        get('coverage').textContent = (partialComparison(review) ? 'Partial coverage' : 'Confirmed coverage') +
            ' · Downloads include all results, even when filtered. Object names may be sensitive.';
        function save(markdown) {
            if (current !== revision || !dialog.open || currentReview !== review || review.blocked)
                return;
            var report = comparisonAssessment(review, decisions, current, attached);
            var body = markdown ? comparisonMarkdown(report) : JSON.stringify(report, null, 2);
            var anchor = document.createElement('a');
            var url = URL.createObjectURL(new Blob([body], { type: markdown ? 'text/markdown;charset=utf-8' : 'application/json' }));
            try {
                anchor.href = url;
                anchor.download = 'sql-cartographer-comparison.' + (markdown ? 'md' : 'json');
                document.body.appendChild(anchor);
                anchor.click();
                get('download').textContent = 'Full ' + (markdown ? 'Markdown' : 'JSON') + ' download requested.';
            }
            finally {
                anchor.remove();
                window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            }
        }
        get('json').onclick = function () { save(false); };
        get('markdown').onclick = function () { save(true); };
    }
    function returnToList() {
        investigate.onclick = null;
        get('impact-note').textContent = '';
        evidence.hidden = true;
        get('review').hidden = false;
        get('facts').replaceChildren();
        get('old').replaceChildren();
        get('new').replaceChildren();
        trigger === null || trigger === void 0 ? void 0 : trigger.focus();
        trigger = null;
    }
    function ready() {
        if (!before.value.trim())
            return 'Load a schema in the ERD editor first.';
        if (!after.value.trim())
            return 'Paste or import schema-qualified CREATE TABLE statements. Table inventories and column lists are confirmed separately.';
        if (!scope.checked)
            return unpaired ? 'Before changed. Review the After draft and confirm the scope again.' :
                'Confirm that both snapshots describe the same database scope.';
        return '';
    }
    function reset(message = '') {
        if (handoff) {
            handoff = false;
            impact.invalidate();
        }
        revision++;
        window.clearTimeout(timer);
        trigger = null;
        returnToList();
        results.replaceChildren();
        currentReview = attached = undefined;
        changes = [];
        get('json').onclick = get('markdown').onclick = null;
        get('download').textContent = get('attached').textContent = '';
        get('share').hidden = get('pages').hidden = true;
        get('pages').replaceChildren();
        decisions = { confirmed: [], rejected: [] };
        renames.replaceChildren();
        renames.hidden = true;
        renames.open = false;
        results.removeAttribute('aria-busy');
        get('totals').textContent = '';
        get('key-totals').textContent = '';
        filter.hidden = true;
        filter.value = '';
        filter.oninput = null;
        get('left-note').textContent = '';
        get('right-note').textContent = draftName;
        get('cancel').hidden = true;
        get('retry').hidden = true;
        retry = null;
        run.hidden = false;
        run.disabled = !!ready();
        status.textContent = message || ready() || 'Unconfirmed lists can leave additions or removals unverified.';
    }
    function draftChanged(name = '') {
        draftName = name;
        newSchemas.value = '';
        scope.checked = right.checked = newKeys.checked = false;
        unpaired = false;
        reset();
    }
    function busy(message) {
        reset(message);
        run.hidden = true;
        get('cancel').hidden = false;
        results.setAttribute('aria-busy', 'true');
        return revision;
    }
    async function read(source) {
        var job = busy('Reading ' + source.name + '…');
        try {
            var text = await source.text();
            if (job !== revision || !dialog.open)
                return;
            if (!text.trim() || text.includes('\0') || text.includes('\uFFFD')) {
                reset('Empty or unreadable DDL. Choose a UTF-8 text file. The draft was kept.');
                return;
            }
            after.value = text;
            draftChanged(source.name);
            after.focus();
        }
        catch (_a) {
            if (job !== revision || !dialog.open)
                return;
            reset('Could not read ' + source.name + '. The draft was kept.');
            retry = source;
            get('retry').hidden = false;
        }
    }
    function showSide(id, side, group, difference, change) {
        var code = get(id), note = get(id + '-note'), text = side.text;
        var table = id === 'old' ? group.before : group.after;
        var column = id === 'old' ? difference === null || difference === void 0 ? void 0 : difference.before : difference === null || difference === void 0 ? void 0 : difference.after;
        var fact = id === 'old' ? change === null || change === void 0 ? void 0 : change.before : change === null || change === void 0 ? void 0 : change.after;
        note.className = '';
        code.replaceChildren();
        if (!table) {
            var schema = (group.before || group.after).schema;
            note.textContent = 'No declaration for ' + group.name + '.';
            code.textContent = side.completeSchemas.has(schema) ?
                'Complete table inventory confirmed for ' + schema + '.' : 'Table inventory unconfirmed for ' + schema + '.';
            return;
        }
        var span = table.span;
        if (column) {
            var token = (fact === null || fact === void 0 ? void 0 : fact.span) || (change ? column.declaration : column.span);
            var line = text.slice(0, token.start).split('\n').length;
            var implication = column.primary && !column.issue && (side.dialect === 'tsql' || side.dialect === 'postgres');
            note.textContent = column.name + ' · Line ' + line + ' · Position ' + column.ordinal +
                (column.primary ? ' · Inline primary key' : '') + (implication ? ' implies NOT NULL' : '') +
                (change && !fact ? ' · ' + change.attribute + ' unspecified' : '') + (column.issue ? ' · ' + column.issue : '');
            var mark = document.createElement('mark');
            mark.textContent = text.slice(token.start, token.end);
            code.append(text.slice(span.start, token.start), mark, text.slice(token.end, span.end));
        }
        else {
            var missing = (difference === null || difference === void 0 ? void 0 : difference.before) || (difference === null || difference === void 0 ? void 0 : difference.after);
            note.textContent = missing ? 'No ' + missing.name + ' declaration in this table.' + (side.complete ? '' : ' Column list unconfirmed.') :
                table.issue || table.name + ' · ' + table.columns.size + ' columns';
            code.textContent = text.slice(span.start, span.end);
        }
    }
    function keyDescription(key) {
        var description = key.kind + (key.name ? ' ' + key.name : '');
        if (key.kind === 'Index' && key.unique)
            description += ' · Unique';
        if (key.target)
            description += ' → ' + key.target + (key.implicit ? ' (implicit primary key)' : '');
        if (key.issue)
            return description + ' · ' + key.issue;
        var pairs = key.columns.map(function (column, i) {
            if (key.remote)
                return column + ' → ' + key.remote[i];
            return column + (key.directions[i] ? ' ' + key.directions[i] : '');
        });
        var options = [key.onDelete && 'ON DELETE ' + key.onDelete, key.onUpdate && 'ON UPDATE ' + key.onUpdate, key.deferral];
        return [description, pairs.join('  ·  '), options.filter(Boolean).join('  ·  ')].filter(Boolean).join('\n');
    }
    function showKeys(id, side, keys, table) {
        var note = get(id + '-note'), code = get(id);
        note.className = 'compare-key-note';
        code.replaceChildren();
        if (!keys.length) {
            note.textContent = 'No matching declaration. ' + (side.keysComplete ? 'Key and index list confirmed.' : 'Key and index list unconfirmed.');
            code.textContent = side.text.slice(table.span.start, table.span.end);
            return;
        }
        note.textContent = keys.map(keyDescription).join('\n\n');
        keys.forEach(function (key, i) {
            var mark = document.createElement('mark');
            mark.textContent = side.text.slice(key.span.start, key.span.end);
            var line = side.text.slice(0, key.span.start).split('\n').length;
            code.append((i ? '\n\n' : '') + 'Line ' + line + ' · ' + key.origin + '\n', mark);
        });
    }
    function inspect(button, group, a, b, title, difference, keys) {
        var _a, _b, _c, _d, _e;
        if (!button.isConnected || !dialog.open)
            return;
        listScroll = dialog.scrollTop;
        configureImpact(group, difference, keys);
        trigger = button;
        get('object').textContent = group.name + ' · ' + title;
        var facts = get('facts');
        facts.replaceChildren();
        function select(change) {
            showSide('old', a, group, difference, change);
            showSide('new', b, group, difference, change);
            Array.from(facts.children).forEach(function (child, i) {
                var _a;
                child.setAttribute('aria-pressed', String(((_a = difference === null || difference === void 0 ? void 0 : difference.changes) === null || _a === void 0 ? void 0 : _a[i]) === change));
            });
        }
        for (const change of (difference === null || difference === void 0 ? void 0 : difference.changes) || []) {
            var chip = document.createElement('button');
            chip.className = 'btn';
            chip.textContent = change.attribute + ' · ' + ((_b = (_a = change.before) === null || _a === void 0 ? void 0 : _a.value) !== null && _b !== void 0 ? _b : 'Unspecified') + ' → ' + ((_d = (_c = change.after) === null || _c === void 0 ? void 0 : _c.value) !== null && _d !== void 0 ? _d : 'Unspecified');
            chip.onclick = function () { select(change); };
            facts.append(chip);
        }
        if (keys) {
            showKeys('old', a, keys.before, group.before);
            showKeys('new', b, keys.after, group.after);
        }
        else
            select((_e = difference === null || difference === void 0 ? void 0 : difference.changes) === null || _e === void 0 ? void 0 : _e[0]);
        get('review').hidden = true;
        evidence.hidden = false;
        dialog.scrollTop = 0;
        get('return').focus();
    }
    const pageSize = 40;
    function renderGroup(group, a, b, query, page) {
        var _a, _b, _c, _d;
        var tableMatches = group.name.toLowerCase().includes(query);
        var rows = tableMatches ? group.differences : group.differences.filter(function (d) {
            var _a, _b;
            return ((_a = d.before) === null || _a === void 0 ? void 0 : _a.name.toLowerCase().includes(query)) || ((_b = d.after) === null || _b === void 0 ? void 0 : _b.name.toLowerCase().includes(query));
        });
        var keys = tableMatches ? group.keyDifferences : group.keyDifferences.filter(function (d) {
            return d.before.concat(d.after).some(k => (keyDescription(k) + ' ' + k.columns.join(' ')).toLowerCase().includes(query));
        });
        var total = rows.length + keys.length + (group.renamed && tableMatches ? 1 : 0);
        if (!tableMatches && !total)
            return;
        var start = page.offset - page.total, end = start + pageSize;
        page.total += Math.max(1, total);
        if (end <= 0 || start >= Math.max(1, total))
            return;
        function row(label, name, style, difference, key) {
            var button = document.createElement('button'), badge = document.createElement('span');
            badge.textContent = label;
            badge.className = style;
            var inspectLabel = document.createElement('span');
            inspectLabel.textContent = 'View declarations →';
            button.append(badge, name, inspectLabel);
            button.onclick = function () { inspect(button, group, a, b, key ? label + ' · ' + name : label, difference, key); };
            return button;
        }
        if (group.membership || group.issue) {
            var label = group.membership || group.issue;
            var style = label === 'Table added' ? 'compare-added' : label === 'Table removed' ? 'compare-removed' : 'compare-gap';
            results.append(row(group.membership && group.issue ? label + ' · Unverified' : label, group.name, style));
            return;
        }
        var box = document.createElement('details'), header = document.createElement('summary');
        header.textContent = group.name + ' · ' + (total ? total + ' to review' : 'No differences in checked attributes');
        box.append(header);
        box.open = !!total;
        if (group.renamed && tableMatches) {
            if (start <= 0)
                box.append(row('Confirmed rename', group.name, 'compare-modified'));
            start--;
            end--;
        }
        keys = keys.slice(Math.max(0, start - rows.length), Math.max(0, end - rows.length));
        rows = rows.slice(Math.max(0, start), Math.max(0, end));
        if (!total) {
            var names = document.createElement('p');
            var columns = Array.from(group.before.columns.values());
            names.textContent = columns.slice(0, pageSize).map(c => c.name).join(', ') + (columns.length > pageSize ? ' … (' + columns.length + ' columns)' : '');
            box.append(names);
        }
        for (const difference of rows) {
            var verdict = difference.verdict;
            var added = verdict === 'Added', removed = verdict === 'Removed';
            var verified = verdict === 'Modified' || verdict === 'Shifted' || verdict === 'Renamed';
            var badge = added ? '+ Added' : removed ? '− Removed' : verdict === 'Renamed' ? 'Confirmed rename' : verified ? verdict : verdict + ' · Unverified';
            var name = ((_a = difference.before) === null || _a === void 0 ? void 0 : _a.name) || difference.after.name;
            if (verdict === 'Renamed')
                name += ' → ' + difference.after.name;
            if (verdict === 'Case conflict')
                name += ' / ' + difference.after.name;
            if ((_b = difference.changes) === null || _b === void 0 ? void 0 : _b.length)
                name += ' · ' + difference.changes.map(function (c) { return c.attribute; }).join(', ');
            if (verdict === 'Shifted')
                name += ' · Position ' + difference.before.ordinal + ' → ' + difference.after.ordinal;
            if (verified && (((_c = difference.before) === null || _c === void 0 ? void 0 : _c.issue) || ((_d = difference.after) === null || _d === void 0 ? void 0 : _d.issue)))
                name += ' · Partial';
            box.append(row(badge, name, added ? 'compare-added' : removed ? 'compare-removed' : verified ? 'compare-modified' : 'compare-gap', difference));
        }
        for (const edit of keys) {
            var key = edit.before[0] || edit.after[0];
            var caption = key.kind + ' · ' + (key.name || key.columns.join(', ') || 'Unnamed');
            if (edit.verdict === 'Name only')
                caption = key.kind + ' · ' + (key.name || 'Unnamed') + ' → ' + (edit.after[0].name || 'Unnamed');
            else
                caption += ' · ' + edit.detail;
            var keyStyle = edit.verdict === 'Review' ? 'compare-gap' : edit.verdict === 'Added' ? 'compare-added' :
                edit.verdict === 'Removed' ? 'compare-removed' : 'compare-modified';
            box.append(row(edit.verdict === 'Review' ? 'Unverified' : edit.verdict, caption, keyStyle, undefined, edit));
        }
        results.append(box);
    }
    function note(side) {
        if (side.blocked)
            return side.blocked;
        var tables = Array.from(side.tables.values());
        var checked = tables.filter(function (t) { return !t.issue; });
        var columns = checked.reduce(function (n, t) { return n + t.columns.size; }, 0);
        var keys = checked.reduce(function (n, t) { return n + t.keys.length; }, 0);
        return checked.length + ' of ' + tables.length + ' tables supported · ' + columns + ' columns · ' + keys + ' keys and indexes';
    }
    function compare(state, sourceId) {
        if (ready() || run.hidden)
            return;
        var search = filter.value;
        var job = busy('Checking table declarations…');
        var dialect = profile.value;
        var work = compareSchemaColumns({ text: before.value, complete: left.checked, dialect: dialect, inventory: oldSchemas.value, keysComplete: oldKeys.checked }, { text: after.value, complete: right.checked, dialect: dialect, inventory: newSchemas.value, keysComplete: newKeys.checked }, scope.checked, state.confirmed);
        function advance() {
            if (job !== revision || !dialog.open)
                return;
            var deadline = performance.now() + 8;
            do {
                var step = work.next();
                if (step.done) {
                    var review = step.value, c = review.counts;
                    var summary = c.matched ? 'Column names · ' + c.matched + ' matched ' + (c.matched === 1 ? 'table' : 'tables') + ' · ' + c.retained + ' retained · ' + c.added + ' added · ' +
                        c.removed + ' removed' : 'No comparable tables in common';
                    if (c.columnsRenamed)
                        summary += ' · ' + c.columnsRenamed + ' confirmed column ' + (c.columnsRenamed === 1 ? 'rename' : 'renames');
                    if (c.tablesRenamed)
                        summary += ' · ' + c.tablesRenamed + ' confirmed table ' + (c.tablesRenamed === 1 ? 'rename' : 'renames');
                    if (c.gaps)
                        summary += ' · ' + c.gaps + ' unverified overall';
                    else if (c.matched && !c.added && !c.removed && !c.columnsRenamed)
                        summary += ' · No column name differences in the matched tables.';
                    reset(review.blocked || summary);
                    get('left-note').textContent = note(review.before);
                    get('right-note').textContent = (draftName ? draftName + ' · ' : '') + note(review.after);
                    if (!review.blocked) {
                        decisions = state;
                        var current = revision;
                        currentReview = review;
                        changes = comparisonChanges(review);
                        enableExports(review, current);
                        renderRenameReview(renames, review.groups, review.before, review.after, state, sourceId || '', function (next, id) {
                            if (dialog.open && current === revision)
                                compare(next, id);
                        });
                        get('totals').textContent = 'Tables · ' + c.tablesAdded + ' added · ' + c.tablesRemoved + ' removed   |   Columns · ' +
                            c.modified + ' modified · ' + c.attributes + ' attribute changes · ' + c.shifted + ' position shifts';
                        get('key-totals').textContent = 'Keys and indexes · ' + c.keysAdded + ' added · ' + c.keysRemoved + ' removed · ' +
                            c.keysModified + ' modified · ' + c.keysRenamed + ' name only';
                        filter.hidden = false;
                        filter.value = search;
                        function draw(offset = 0) {
                            if (revision !== current)
                                return;
                            results.replaceChildren();
                            var query = filter.value.trim().toLowerCase();
                            var page = { offset: offset, total: 0 }, pager = get('pages');
                            for (const group of review.groups)
                                renderGroup(group, review.before, review.after, query, page);
                            pager.replaceChildren();
                            pager.hidden = page.total <= pageSize;
                            if (!pager.hidden) {
                                function move(label, next) {
                                    var button = document.createElement('button');
                                    button.className = 'btn';
                                    button.textContent = label;
                                    button.disabled = next < 0 || next >= page.total;
                                    button.onclick = function () {
                                        var _a;
                                        if (!button.isConnected)
                                            return;
                                        draw(next);
                                        (_a = pager.querySelector('button:enabled')) === null || _a === void 0 ? void 0 : _a.focus();
                                    };
                                    return button;
                                }
                                pager.append(move('Previous', offset - pageSize), (offset + 1) + '–' + Math.min(offset + pageSize, page.total) + ' of ' + page.total, move('Next', offset + pageSize));
                            }
                            if (!results.children.length)
                                results.textContent = 'No matching differences. Clear the filter to see all tables.';
                        }
                        filter.oninput = function () { draw(); };
                        draw();
                    }
                    if (sourceId !== undefined && !renames.hidden) {
                        renames.open = true;
                        var focus = renames.querySelector('[data-action="choose"]') ||
                            renames.querySelector('[data-action="undo"]') || renames.querySelector('summary');
                        focus.focus();
                    }
                    else {
                        run.focus({ preventScroll: true });
                        status.scrollIntoView({ block: 'nearest' });
                    }
                    return;
                }
            } while (performance.now() < deadline);
            timer = window.setTimeout(advance, 0);
        }
        timer = window.setTimeout(advance, 0);
    }
    run.onclick = function () { compare(decisions); };
    oldSchemas.oninput = newSchemas.oninput = function () { reset(); };
    profile.onchange = function () {
        oldSchemas.value = newSchemas.value = '';
        scope.checked = left.checked = right.checked = oldKeys.checked = newKeys.checked = false;
        reset();
    };
    after.oninput = function () { draftChanged(); };
    scope.onchange = left.onchange = right.onchange = oldKeys.onchange = newKeys.onchange = function () { reset(); };
    get('import').onclick = function () { file.click(); };
    file.onchange = function () {
        var _a;
        var source = (_a = file.files) === null || _a === void 0 ? void 0 : _a[0];
        file.value = '';
        if (!source || !dialog.open)
            return;
        if (after.value && !window.confirm('Replace the current After draft with this file?'))
            return;
        read(source);
    };
    get('retry').onclick = function () { if (retry)
        read(retry); };
    get('discard').onclick = function () {
        after.value = '';
        draftChanged();
        after.focus();
    };
    get('cancel').onclick = function () { reset('Cancelled. No comparison results kept.'); after.focus(); };
    get('return').onclick = returnToList;
    function close() {
        reset();
        dialog.close();
    }
    get('close').onclick = close;
    function handleEscape(event) {
        event.preventDefault();
        if (evidence.hidden)
            close();
        else
            returnToList();
    }
    dialog.onkeydown = function (event) {
        event.stopPropagation();
        if (event.key === 'Escape')
            handleEscape(event);
    };
    dialog.oncancel = handleEscape;
    return {
        inImpact: function () { return handoff; },
        open: function (source) {
            schema = source;
            before.value = source.text;
            reset();
            dialog.showModal();
            dialog.scrollTop = 0;
        },
        invalidate: function () {
            if (handoff)
                reset();
            unpaired = !!after.value;
            oldSchemas.value = newSchemas.value = '';
            left.checked = right.checked = scope.checked = oldKeys.checked = newKeys.checked = false;
            if (dialog.open)
                close();
        }
    };
}
//# sourceMappingURL=schema-compare.js.map