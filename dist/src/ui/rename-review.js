"use strict";
function renderRenameReview(host, groups, before, after, state, sourceId, change) {
    var sources = renameSources(groups);
    if (!sources.length && !state.previous)
        return;
    function title(item) {
        return item.table.name + (item.column ? '.' + item.column.name : '');
    }
    function identity(item) {
        var _a;
        return JSON.stringify([item.table.name, (_a = item.column) === null || _a === void 0 ? void 0 : _a.name]);
    }
    function button(text, action, click) {
        var control = document.createElement('button');
        control.type = 'button';
        control.className = 'btn';
        control.dataset.action = action;
        control.textContent = text;
        control.onclick = function () {
            if (control.isConnected && host.open)
                click();
        };
        return control;
    }
    var heading = document.createElement('summary');
    heading.textContent = 'Review renames · ' + state.confirmed.length + ' confirmed · ' + state.rejected.length + ' rejected';
    var body = document.createElement('div'), tools = document.createElement('div');
    body.className = 'rename-body';
    tools.className = 'compare-line';
    var picker = document.createElement('select');
    picker.id = 'compare-source';
    const limit = 40;
    function search(label, refresh) {
        var field = document.createElement('input');
        field.type = 'search';
        field.placeholder = label;
        field.setAttribute('aria-label', label);
        field.oninput = refresh;
        return field;
    }
    function commit(confirmed, rejected) {
        change({ confirmed: confirmed, rejected: rejected, previous: state }, picker.value);
    }
    if (state.previous) {
        tools.append(button('Undo last decision', 'undo', function () { change(state.previous, picker.value); }));
    }
    body.append(tools);
    for (const pair of state.confirmed) {
        var row = document.createElement('div');
        row.className = 'rename-decision';
        var label = pair.column ? pair.from + '.' + pair.column + ' → ' + pair.to + '.' + pair.replacement : pair.from + ' → ' + pair.to;
        row.append('Confirmed by you · ' + label);
        function remove() {
            function keep(d) {
                return d !== pair && (!!pair.column || d.from !== pair.from || d.to !== pair.to);
            }
            commit(state.confirmed.filter(keep), state.rejected.filter(keep));
        }
        var removeButton = button('Remove pairing', 'remove', remove);
        removeButton.setAttribute('aria-label', 'Remove pairing ' + label);
        row.append(removeButton);
        body.append(row);
    }
    var choices = document.createElement('div'), preview = document.createElement('div');
    var targetFilter = search('Filter After names', showChoices);
    var sourceFilter = search('Filter Before names', listSources);
    choices.className = 'rename-choices';
    preview.className = 'rename-preview';
    function declaration(item, snapshot, label) {
        var _a;
        var section = document.createElement('section'), code = document.createElement('pre');
        var span = ((_a = item.column) === null || _a === void 0 ? void 0 : _a.declaration) || item.table.span;
        code.textContent = snapshot.text.slice(span.start, span.end);
        section.append(label + ' · ' + title(item), code);
        return section;
    }
    function showChoices() {
        var _a, _b;
        if (!picker.isConnected)
            return;
        choices.replaceChildren();
        preview.replaceChildren();
        const source = sources.find(s => identity(s) === picker.value);
        targetFilter.hidden = !source || source.targets.length <= limit;
        if (!source)
            return;
        var rejected = new Set(state.rejected.filter(d => { var _a; return d.from === source.table.name && d.column === ((_a = source.column) === null || _a === void 0 ? void 0 : _a.name); })
            .map(d => JSON.stringify([d.to, d.replacement])));
        var query = targetFilter.value.trim().toLowerCase();
        for (const target of source.targets) {
            if (rejected.has(identity(target)))
                continue;
            if (query && !title(target).toLowerCase().includes(query))
                continue;
            if (choices.childElementCount === limit) {
                choices.append('Showing the first 40 matches. Filter After names for more.');
                break;
            }
            const reasons = renameReasons(source, target);
            const pair = { from: source.table.name, to: target.table.name,
                column: (_a = source.column) === null || _a === void 0 ? void 0 : _a.name, replacement: (_b = target.column) === null || _b === void 0 ? void 0 : _b.name };
            const option = button(title(target), 'choose', function () {
                for (const other of Array.from(choices.children))
                    other.setAttribute('aria-pressed', String(other === option));
                var evidence = document.createElement('div'), actions = document.createElement('div');
                evidence.className = 'compare-pair';
                evidence.append(declaration(source, before, 'Before'), declaration(target, after, 'After'));
                actions.className = 'compare-line';
                var confirm = button('Confirm rename', 'confirm', function () { commit([...state.confirmed, pair], state.rejected); });
                confirm.classList.add('primary');
                actions.append(confirm, button('Reject pair', 'reject', function () { commit(state.confirmed, [...state.rejected, pair]); }));
                preview.replaceChildren(evidence, actions);
                confirm.focus();
            });
            var reason = document.createElement('span');
            reason.textContent = reasons.length ? reasons.join(' · ') : 'Manual choice';
            option.append(reason);
            option.setAttribute('aria-pressed', 'false');
            choices.append(option);
        }
        if (!choices.childElementCount)
            choices.textContent = query ? 'No matching names.' : 'All pairs for this name were rejected. Undo to review again.';
    }
    function listSources() {
        picker.replaceChildren();
        var query = sourceFilter.value.trim().toLowerCase();
        for (const source of sources) {
            if (query && !title(source).toLowerCase().includes(query))
                continue;
            picker.add(new Option(title(source), identity(source)));
            if (picker.length === limit)
                break;
        }
        targetFilter.value = '';
        showChoices();
    }
    if (sources.length) {
        var sourceLabel = document.createElement('label');
        sourceLabel.htmlFor = picker.id;
        sourceLabel.textContent = 'Before';
        picker.onchange = function () { targetFilter.value = ''; showChoices(); };
        tools.prepend(sourceLabel, picker);
        var help = document.createElement('p');
        help.textContent = 'Choose an After name to inspect both declarations. Only confirmation changes the comparison.';
        if (sources.length > limit) {
            tools.prepend(sourceFilter);
            help.textContent += ' Showing up to 40 Before names. Filter to find others.';
        }
        body.append(help, targetFilter, choices, preview);
    }
    host.replaceChildren(heading, body);
    host.hidden = false;
    if (sources.length) {
        var preferred = sources.find(s => identity(s) === sourceId);
        if (preferred && sources.indexOf(preferred) >= limit)
            sourceFilter.value = title(preferred);
        listSources();
        if (preferred) {
            picker.value = sourceId;
            showChoices();
        }
    }
}
//# sourceMappingURL=rename-review.js.map