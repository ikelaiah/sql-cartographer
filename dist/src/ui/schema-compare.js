"use strict";
/* Keep both the draft and its confirmation state local to this ERD tab.
   Any input change invalidates pending reads, analysis and evidence links. */
function createSchemaComparison() {
    function get(id) { return document.getElementById('compare-' + id); }
    var dialog = get('dialog');
    var before = get('before'), after = get('after');
    var scope = get('scope'), left = get('left'), right = get('right');
    var file = get('file'), run = get('run');
    var status = get('status'), results = get('results'), evidence = get('evidence');
    var revision = 0, timer;
    var trigger = null;
    var retry = null;
    var draftName = '', unpaired = false;
    function returnToList() {
        evidence.hidden = true;
        get('review').hidden = false;
        get('old').replaceChildren();
        get('new').replaceChildren();
        trigger === null || trigger === void 0 ? void 0 : trigger.focus();
        trigger = null;
    }
    function ready() {
        if (!before.value.trim())
            return 'Load a schema in the ERD editor first.';
        if (!after.value.trim())
            return 'Paste or import schema-qualified CREATE TABLE statements. Use INT, INTEGER or BIGINT columns.';
        if (!scope.checked)
            return unpaired ? 'Before changed. Review the After draft and confirm the scope again.' :
                'Confirm that both snapshots describe the same database scope.';
        return '';
    }
    function reset(message = '') {
        revision++;
        window.clearTimeout(timer);
        trigger = null;
        returnToList();
        results.replaceChildren();
        results.removeAttribute('aria-busy');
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
        scope.checked = right.checked = false;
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
    function showSide(id, text, table, column, other, complete) {
        var code = get(id), note = get(id + '-note'), span = table.span;
        code.replaceChildren();
        if (column) {
            var token = column.span;
            var line = text.slice(0, token.start).split('\n').length;
            note.textContent = column.name + ' · Line ' + line;
            var mark = document.createElement('mark');
            mark.textContent = text.slice(token.start, token.end);
            code.append(text.slice(span.start, token.start), mark, text.slice(token.end, span.end));
        }
        else {
            note.textContent = 'No ' + other.name + ' declaration in this table.' + (complete ? '' : ' Column list unconfirmed.');
            code.textContent = text.slice(span.start, span.end);
        }
    }
    function renderGroup(group, a, b) {
        var _a;
        if (group.issue) {
            var warning = document.createElement('div');
            warning.className = 'compare-gap';
            warning.textContent = group.name + ' · ' + group.issue;
            results.append(warning);
            return;
        }
        var box = document.createElement('details'), header = document.createElement('summary');
        header.textContent = group.name + ' · ' + (group.differences.length ?
            group.differences.length + ' to review' : 'No column name differences');
        box.append(header);
        box.open = !!group.differences.length;
        if (!group.differences.length) {
            var names = document.createElement('p');
            names.textContent = Array.from(group.before.columns.values(), function (c) { return c.name; }).join(', ');
            box.append(names);
        }
        for (const difference of group.differences) {
            const row = document.createElement('button'), badge = document.createElement('span');
            const label = difference.verdict;
            var added = label === 'Added', removed = label === 'Removed';
            badge.textContent = added ? '+ Added' : removed ? '− Removed' : label + ' · Unverified';
            badge.className = added ? 'compare-added' : removed ? 'compare-removed' : 'compare-gap';
            var name = ((_a = difference.before) === null || _a === void 0 ? void 0 : _a.name) || difference.after.name;
            if (difference.before && difference.after)
                name += ' / ' + difference.after.name;
            var inspect = document.createElement('span');
            inspect.textContent = 'View declarations →';
            row.append(badge, name, inspect);
            row.onclick = function () {
                if (!box.isConnected || !dialog.open)
                    return;
                trigger = row;
                get('object').textContent = group.name + ' · ' + badge.textContent;
                showSide('old', a.text, group.before, difference.before, difference.after, a.complete);
                showSide('new', b.text, group.after, difference.after, difference.before, b.complete);
                get('review').hidden = true;
                evidence.hidden = false;
                dialog.scrollTop = 0;
                get('return').focus();
            };
            box.append(row);
        }
        results.append(box);
    }
    function note(side) {
        if (side.blocked)
            return side.blocked;
        var tables = Array.from(side.tables.values());
        var checked = tables.filter(function (t) { return !t.issue; });
        var columns = checked.reduce(function (n, t) { return n + t.columns.size; }, 0);
        return checked.length + ' of ' + tables.length + ' tables supported · ' + columns + ' columns';
    }
    function compare() {
        if (ready() || run.hidden)
            return;
        var job = busy('Checking table declarations…');
        var work = compareSchemaColumns({ text: before.value, complete: left.checked }, { text: after.value, complete: right.checked }, scope.checked);
        function advance() {
            if (job !== revision || !dialog.open)
                return;
            var deadline = performance.now() + 8;
            do {
                var step = work.next();
                if (step.done) {
                    var review = step.value, c = review.counts;
                    var summary = c.matched ? c.matched + ' matched ' + (c.matched === 1 ? 'table' : 'tables') + ' · ' + c.retained + ' retained · ' + c.added + ' added · ' +
                        c.removed + ' removed' : 'No comparable tables';
                    if (c.gaps)
                        summary += ' · ' + c.gaps + ' unverified';
                    else if (c.matched && !c.added && !c.removed)
                        summary += ' · No column name differences in the matched tables.';
                    reset(review.blocked || summary);
                    get('left-note').textContent = note(review.before);
                    get('right-note').textContent = (draftName ? draftName + ' · ' : '') + note(review.after);
                    for (const group of review.groups)
                        renderGroup(group, review.before, review.after);
                    run.focus({ preventScroll: true });
                    status.scrollIntoView({ block: 'nearest' });
                    return;
                }
            } while (performance.now() < deadline);
            timer = window.setTimeout(advance, 0);
        }
        timer = window.setTimeout(advance, 0);
    }
    run.onclick = compare;
    after.oninput = function () { draftChanged(); };
    scope.onchange = left.onchange = right.onchange = function () { reset(); };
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
        open: function (text) {
            before.value = text;
            reset();
            dialog.showModal();
            dialog.scrollTop = 0;
        },
        invalidate: function () {
            unpaired = !!after.value;
            left.checked = right.checked = scope.checked = false;
            if (dialog.open)
                close();
        }
    };
}
//# sourceMappingURL=schema-compare.js.map