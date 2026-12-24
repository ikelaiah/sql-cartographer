"use strict";
function createImpactView() {
    function get(id) { return document.getElementById('impact-' + id); }
    var dialog = get('dialog');
    var editor = get('sql');
    var files = get('files');
    var reports = get('reports');
    var dialect = get('dialect');
    var scope = get('scope');
    var subject = get('subject');
    var catalogue = get('catalogue');
    var catalogueFile = get('cat-file');
    var metadata = null;
    var catalogueRevision = 0, readingCatalogue = false;
    var catalogueError = '';
    var run = get('run');
    var status = get('status'), output = get('results'), list = get('sources');
    var evidence = get('evidence'), review = get('review');
    var code = evidence.querySelector('pre');
    var attachments = [];
    var nextId = 1, revision = 0, timer;
    var target = null;
    var operation = 'uses';
    var proposedName = get('name');
    var confirmed = get('confirm');
    var defaultSupport = get('support').textContent;
    function profile() { return dialect.value; }
    function clearProposal() {
        proposedName.value = '';
        confirmed.checked = false;
    }
    var reviewed = false;
    var trigger = null;
    var scroll = 0;
    function add(parent, tag, text) {
        var el = document.createElement(tag);
        el.textContent = text;
        parent.appendChild(el);
        return el;
    }
    function action(parent, label, click) {
        var button = add(parent, 'button', label);
        button.className = 'btn';
        button.onclick = click;
        return button;
    }
    function backToResults() {
        evidence.hidden = true;
        code.replaceChildren();
        review.hidden = false;
        if (trigger) {
            dialog.scrollTop = scroll;
            trigger.focus({ preventScroll: true });
            trigger = null;
        }
    }
    var lineStarts = new Map();
    function locationButton(parent, source, span, role = '') {
        var starts = lineStarts.get(source);
        if (!starts) {
            starts = [0];
            var newline = /\r\n?|\n/g;
            while (newline.exec(source.text))
                starts.push(newline.lastIndex);
            lineStarts.set(source, starts);
        }
        var low = 0, high = starts.length;
        while (low + 1 < high) {
            var mid = Math.floor((low + high) / 2);
            if (starts[mid] <= span.start)
                low = mid;
            else
                high = mid;
        }
        var location = (role ? role + ' · ' : '') + 'Line ' + (low + 1) + ', column ' + (span.start - starts[low] + 1);
        var button = action(parent, location, function () {
            trigger = button;
            scroll = dialog.scrollTop;
            review.hidden = true;
            evidence.hidden = false;
            get('location').textContent = sourceLabel(source) + ' · ' + location;
            code.replaceChildren(source.text.slice(0, span.start));
            var mark = add(code, 'mark', source.text.slice(span.start, span.end));
            code.append(source.text.slice(span.end));
            dialog.scrollTop = 0;
            get('return').focus();
            mark.scrollIntoView({ block: 'center', inline: 'nearest' });
        });
        button.setAttribute('aria-label', 'Show evidence in ' + sourceLabel(source) + ', ' + location);
    }
    function sources() {
        var current = attachments.filter(function (f) { return f.state === 'Ready'; });
        if (editor.value.trim())
            current.unshift({ id: 0, name: 'Pasted SQL', text: editor.value });
        return current;
    }
    function sourceLabel(source) {
        return source.id > 0 ? '#' + source.id + ' ' + source.name : source.name;
    }
    function inventory(result) {
        list.replaceChildren();
        function item(source, state) {
            var row = add(list, 'li', '');
            var checked = result === null || result === void 0 ? void 0 : result.coverage.find(function (c) { return c.sourceId === source.id; });
            add(row, 'span', sourceLabel(source) + ' · ' + ((checked === null || checked === void 0 ? void 0 : checked.status) || state));
            return row;
        }
        if (editor.value.trim())
            item({ id: 0, name: 'Pasted SQL', text: editor.value }, 'Ready');
        attachments.forEach(function (file) {
            var row = item(file, file.state);
            if (file.state === 'Failed')
                action(row, 'Retry', function () { read(file); });
            var remove = action(row, 'Remove', function () {
                attachments = attachments.filter(function (f) { return f !== file; });
                reset();
                get('import').focus();
            });
            remove.setAttribute('aria-label', 'Remove ' + sourceLabel(file));
            if (file.reportScope) {
                var label = add(row, 'label', '');
                var box = document.createElement('input');
                box.type = 'checkbox';
                box.id = 'impact-same-' + file.id;
                box.checked = file.reportScope === 'same';
                box.setAttribute('aria-label', sourceLabel(file) + ' uses the same database as the DDL');
                label.append(box, ' Same database as the DDL');
                box.onchange = function () {
                    var _a;
                    file.reportScope = box.checked ? 'same' : 'unconfirmed';
                    reset();
                    (_a = document.getElementById(box.id)) === null || _a === void 0 ? void 0 : _a.focus();
                };
            }
        });
    }
    function finish() {
        window.clearTimeout(timer);
        timer = undefined;
        run.disabled = false;
        get('cancel').hidden = true;
        output.removeAttribute('aria-busy');
    }
    function reset(message) {
        revision++;
        reviewed = false;
        finish();
        trigger = null;
        backToResults();
        output.replaceChildren();
        output.parentElement.scrollTop = 0;
        lineStarts.clear();
        inventory();
        var pending = attachments.some(function (f) { return f.state === 'Reading'; });
        var empty = !editor.value.trim() && !attachments.length;
        var ddlConsumers = target === null || target === void 0 ? void 0 : target.schema.entities.some(function (e) {
            return e.kind === 'view' || e.keys.some(function (k) { return k.kind === 'fk'; });
        });
        var renaming = operation === 'rename';
        var valid = !renaming || !!impactNewName(proposedName.value, profile());
        proposedName.setAttribute('aria-invalid', String(!valid && !!proposedName.value));
        confirmed.disabled = !valid;
        get('support').textContent = profile() === 'tsql' ? defaultSupport :
            'Use schema-qualified names. Procedure calls, RDL, catalogue evidence and foreign keys require T-SQL.';
        get('name-help').textContent = (!valid && proposedName.value ? 'Invalid name. ' : '') + 'Enter one name without the schema. Use ' +
            (profile() === 'tsql' ? 'brackets' : 'double quotes') + ' for reserved words. SQL stays unchanged.';
        var reason = profile() !== 'tsql' && metadata ? 'Remove the catalogue to check this dialect. Synonyms require T-SQL.' :
            scope.value !== 'current' ? 'Confirm that the SQL uses the same database as the DDL before binding names.' :
                pending || readingCatalogue ? 'Reading local files…' : catalogueError ? catalogueError :
                    !valid ? 'Enter one valid name without the schema.' :
                        renaming && !confirmed.checked ? 'Confirm the proposed name before checking the rename.' :
                            !ddlConsumers && empty ? 'No consumer SQL supplied. Paste SQL or add SQL or RDL files.' :
                                !ddlConsumers && !sources().length ? 'No readable files. Retry or remove failed inputs.' : '';
        run.disabled = !!reason;
        status.textContent = reason || message || (empty ? 'No consumer SQL supplied. You can check declarations in the DDL.' : 'Ready to check the supplied inputs.');
    }
    async function read(file) {
        file.state = 'Reading';
        reset();
        try {
            file.text = await file.file.text();
            file.state = 'Ready';
        }
        catch (_a) {
            file.state = 'Failed';
        }
        if (attachments.includes(file))
            reset();
    }
    function render(result, inputs) {
        var _a, _b;
        finish();
        inventory(result);
        if (result.blocked) {
            status.textContent = result.blocked;
            return;
        }
        reviewed = true;
        var byId = new Map(inputs.map(function (s) { return [s.id, s]; }));
        var failed = attachments.filter(function (f) { return f.state === 'Failed'; });
        var statements = result.findings.filter(function (f) { return f.distance === 1; });
        var downstream = result.findings.filter(function (f) { return (f.distance || 0) > 1; });
        var constraints = result.findings.filter(function (f) { return !!f.constraint; }).length;
        var total = statements.reduce(function (n, f) { return n + f.references.length; }, 0);
        var count = statements.length;
        var gaps = result.gaps.length + failed.length;
        var named = statements.some(function (f) { return !!f.name; });
        var summary = count || constraints ? count + (named ? ' direct consumer' : ' direct statement') + (count === 1 ? '' : 's') + ' · ' + total + ' reference' + (total === 1 ? '' : 's') :
            'No established consumers in the supplied inputs';
        if (result.rename) {
            var lost = 0, added = 0;
            for (const item of statements)
                for (const r of item.references) {
                    if (((_a = r.change) === null || _a === void 0 ? void 0 : _a.verdict) === 'Lost')
                        lost++;
                    if (((_b = r.change) === null || _b === void 0 ? void 0 : _b.verdict) === 'Newly bound')
                        added++;
                }
            summary = total + ' compared · ' + lost + ' lost · ' + added + ' newly bound';
            add(output, 'div', result.rename.before + ' → ' + result.rename.after).className = 'impact-transition';
            locationButton(output, byId.get(IMPACT_DDL_ID), result.rename.declaration, 'Original declaration');
        }
        status.textContent = summary + (constraints ? ' · ' + constraints + ' foreign key' + (constraints === 1 ? '' : 's') : '') +
            (downstream.length ? ' · ' + downstream.length + ' downstream' : '') + ' · ' + gaps + ' unknown' + (gaps === 1 ? '' : 's');
        if (!inputs.some(function (s) { return s.id >= 0; }))
            add(output, 'p', 'DDL only. No separate consumer files checked.');
        if (gaps)
            add(output, 'p', 'Coverage is incomplete. Unchecked SQL may contain other uses.');
        var commands = new Map();
        function locations(parent, item, refs) {
            var raw = byId.get(item.sourceId);
            var source = raw;
            if (item.command) {
                var command = item.command;
                if (!commands.has(command))
                    commands.set(command, { id: raw.id,
                        name: raw.name + ' · ' + command.name + ' · decoded SQL', text: command.text });
                source = commands.get(command);
            }
            for (const ref of refs) {
                if (ref.change) {
                    var detail = add(parent, 'div', '');
                    detail.className = 'impact-comparison';
                    add(detail, 'strong', ref.change.verdict);
                    detail.append(' · ' + ref.change.before + ' → ' + ref.change.after);
                }
                locationButton(parent, source, ref, ref.role + (ref.mapped && ref.column ? ' · ' + ref.column : ''));
                if (ref.output && ref.mapped)
                    locationButton(parent, source, ref.output, 'Output · ' + ref.output.name);
            }
            if (item.command)
                locationButton(parent, raw, item.command.xml, 'Command XML');
        }
        function title(f) {
            return f.constraint || f.name || sourceLabel(byId.get(f.sourceId));
        }
        function sourceInfo(f) {
            var kind = f.kind === 'procedure' ? 'Procedure · ' : f.kind === 'view' ? 'View · ' : '';
            return kind + sourceLabel(byId.get(f.sourceId));
        }
        function paths(card, finding) {
            for (const [i, link] of (finding.parents || []).entries()) {
                const path = add(card, 'details', '');
                path.className = 'impact-path';
                var parent = result.findings[link.index];
                var label = parent.distance >= finding.distance ? 'Also reached' : i ? 'Alternate path' : 'Trace path';
                add(path, 'summary', label + ' via ' + title(parent));
                // Materialize only the requested path. Follow the first (shortest)
                // predecessor until a direct consumer, even for a cycle back edge.
                path.ontoggle = function () {
                    if (!path.open || path.querySelector('ol'))
                        return;
                    var hops = [{ item: finding, refs: link.references }];
                    var cursor = result.findings[link.index];
                    while (true) {
                        hops.push({ item: cursor, refs: cursor.references });
                        if (cursor.distance === 1)
                            break;
                        cursor = result.findings[cursor.parents[0].index];
                    }
                    var steps = add(path, 'ol', '');
                    for (const hop of hops.reverse()) {
                        var row = add(steps, 'li', '');
                        add(row, 'strong', title(hop.item));
                        if (hop.item.name)
                            add(row, 'div', sourceInfo(hop.item)).className = 'impact-source';
                        locations(row, hop.item, hop.refs);
                    }
                };
            }
        }
        function findingCard(finding) {
            var card = add(output, 'article', '');
            add(card, 'strong', title(finding));
            if (finding.name)
                add(card, 'div', sourceInfo(finding)).className = 'impact-source';
            card.className = finding.effect === 'exposure' ? 'impact-downstream' : finding.effect === 'lost' ? 'impact-loss' : finding.effect === 'use' ? 'impact-use' : 'impact-warning';
            if (finding.effect === 'comparison') {
                var changes = finding.references.map(function (r) { var _a; return (_a = r.change) === null || _a === void 0 ? void 0 : _a.verdict; });
                if (changes.includes('Lost'))
                    card.className = 'impact-loss';
                else if (changes.every(function (c) { return c === 'Retained' || c === 'Newly bound'; }))
                    card.className = 'impact-use';
            }
            if (finding.effect === 'retained')
                card.className = 'impact-use';
            var positional = finding.references.some(function (r) { return r.role === 'Positional insert'; });
            var reason = finding.effect === 'comparison' ? '' : finding.effect === 'retained' ?
                'Retained · The supplied output or object name still resolves.' :
                finding.effect === 'exposure' ?
                    finding.kind === 'report' ? 'Contains a dependent dataset. No report field failure is established.' :
                        operation !== 'uses' ? 'Availability risk · Depends on an affected definition. Its own binding may remain valid.' :
                            'Depends on a supplied definition that uses the target.' :
                    finding.effect === 'constraint' && result.rename ? 'Review the declared key pair. Constraint updates are untested.' :
                        finding.effect === 'constraint' ? 'Review the declared key pair before dropping this target. No cascade is assumed.' :
                            finding.effect === 'shape' ? positional ? 'Shape risk · INSERT omits its column list. Value positions may change.' :
                                'Shape risk · A wildcard may return different columns after the drop.' :
                                finding.effect === 'lost' ? 'Error · The unchanged statement would lose this binding after the proposed drop.' :
                                    'Exact use · The supplied declaration matches this reference.';
            if (reason)
                add(card, 'p', reason);
            var evidence = new Set();
            finding.references.forEach(function (r) { if (r.evidence)
                evidence.add(r.evidence); });
            evidence.forEach(function (text) { add(card, 'p', text).className = 'impact-proof'; });
            locations(card, finding, finding.references);
            paths(card, finding);
        }
        if (statements.length)
            add(output, 'h3', (result.rename ? 'Name comparisons · ' : 'Direct · ') + statements.length);
        statements.forEach(findingCard);
        if (downstream.length) {
            add(output, 'h3', 'Downstream · ' + downstream.length);
            downstream.forEach(findingCard);
        }
        if (constraints) {
            add(output, 'h3', 'Declared foreign keys');
            result.findings.filter(function (f) { return f.constraint; }).forEach(findingCard);
        }
        if (gaps)
            add(output, 'h3', result.rename ? 'Untested references' : 'Unknown dependencies');
        failed.forEach(function (f) { add(output, 'p', sourceLabel(f) + ' could not be read.'); });
        result.gaps.forEach(function (gap) {
            var source = byId.get(gap.sourceId);
            var card = add(output, 'article', '');
            add(card, 'strong', sourceLabel(source));
            add(card, 'p', gap.reason);
            if (gap.command)
                locations(card, gap, [Object.assign(Object.assign({}, gap.span), { role: 'Command' })]);
            else if (gap.span.end > gap.span.start)
                locationButton(card, source, gap.span);
        });
    }
    function check() {
        reset();
        if (run.disabled || !target)
            return;
        var inputs = sources();
        var search = analyseImpact(target.schema, target.table.id, subject.value === 'table' ? null : target.column, inputs, operation === 'drop', metadata === null || metadata === void 0 ? void 0 : metadata.catalogue, { dialect: profile(),
            rename: operation === 'rename' ? { name: proposedName.value, confirmed: confirmed.checked } : undefined });
        var ddl = { id: IMPACT_DDL_ID, name: 'Schema DDL', text: target.schema.text };
        var job = revision;
        run.disabled = true;
        get('cancel').hidden = false;
        output.setAttribute('aria-busy', 'true');
        status.textContent = 'Checking direct references…';
        function advance() {
            if (job !== revision || !dialog.open)
                return;
            var step = search.next();
            if (step.done) {
                render(step.value, inputs.concat(ddl));
                return;
            }
            timer = window.setTimeout(advance, 0);
        }
        timer = window.setTimeout(advance, 0);
    }
    function mode(next) {
        operation = next;
        clearProposal();
        var whole = subject.value === 'table';
        if (target)
            get('target').textContent = target.table.name + (whole ? '' : '.' + target.column);
        get('drop').textContent = whole ? 'Drop table' : 'Drop column';
        get('rename').textContent = whole ? 'Rename table' : 'Rename column';
        get('name-label').textContent = whole ? 'New table name' : 'New column name';
        get('proposal').hidden = operation !== 'rename';
        for (const name of ['uses', 'drop', 'rename'])
            get(name).setAttribute('aria-pressed', String(operation === name));
        if (operation !== 'rename' && (reviewed || timer !== undefined))
            check();
        else
            reset();
    }
    function invalidate() {
        target = null;
        if (dialog.open)
            dialog.close();
        reset();
    }
    get('back').onclick = invalidate;
    get('return').onclick = backToResults;
    dialog.oncancel = function (event) {
        if (!evidence.hidden) {
            event.preventDefault();
            backToResults();
        }
        else
            invalidate();
    };
    dialog.onkeydown = function (event) {
        event.stopPropagation();
        // A repeated native cancel request may be non-cancelable. Handle the
        // inner evidence step before the browser tries to dismiss the dialog.
        if (event.key === 'Escape' && !evidence.hidden) {
            event.preventDefault();
            backToResults();
        }
    };
    get('uses').onclick = function () { mode('uses'); };
    get('drop').onclick = function () { mode('drop'); };
    get('rename').onclick = function () {
        if (operation !== 'rename')
            mode('rename');
        proposedName.focus();
    };
    get('discard').onclick = function () {
        reset();
        mode('uses');
        get('uses').focus();
    };
    proposedName.oninput = function () { confirmed.checked = false; reset(); };
    confirmed.onchange = function () { reset(); };
    subject.onchange = function () { mode(operation); };
    run.onclick = check;
    get('cancel').onclick = function () { reset('Check cancelled. No results retained.'); run.focus(); };
    editor.oninput = function () { reset(); };
    function updateCatalogue(error = '') {
        catalogueRevision++;
        readingCatalogue = false;
        metadata = catalogue.value.trim() ? parseCatalogue(catalogue.value) : null;
        catalogueError = error;
        if (metadata && (metadata.diagnostics.some(function (d) { return d.severity === 'error'; }) || !metadata.objectCount)) {
            catalogueError = 'Supply a valid object catalogue or remove the attachment.';
        }
        get('cat-summary').textContent = catalogueError ? 'Check input' : metadata ? catalogueSummary(metadata.catalogue) : 'Optional';
        reset();
    }
    catalogue.oninput = function () { updateCatalogue(); };
    get('cat-clear').onclick = function () { catalogue.value = ''; updateCatalogue(); catalogue.focus(); };
    get('cat-import').onclick = function () { catalogueFile.click(); };
    catalogueFile.onchange = async function () {
        var _a;
        var file = (_a = catalogueFile.files) === null || _a === void 0 ? void 0 : _a[0];
        if (!file)
            return;
        catalogueFile.value = '';
        var job = ++catalogueRevision;
        readingCatalogue = true;
        reset();
        try {
            var text = await file.text();
            if (job !== catalogueRevision)
                return;
            catalogue.value = text;
            updateCatalogue();
        }
        catch (_b) {
            if (job === catalogueRevision)
                updateCatalogue('Catalogue file could not be read. Retry or remove it.');
        }
    };
    dialect.onchange = scope.onchange = function () { confirmed.checked = false; reset(); };
    get('import').onclick = function () { files.click(); };
    get('add-report').onclick = function () { reports.click(); };
    function attach(input) {
        Array.from(input.files || []).forEach(function (file) {
            var attachment = { id: nextId++, file: file, name: file.name, text: '', state: 'Reading' };
            if (input === reports)
                attachment.reportScope = 'unconfirmed';
            attachments.push(attachment);
            read(attachment);
        });
        input.value = '';
    }
    files.onchange = function () { attach(files); };
    reports.onchange = function () { attach(reports); };
    get('clear').onclick = function () {
        editor.value = '';
        attachments = [];
        clearProposal();
        catalogue.value = '';
        updateCatalogue();
        editor.focus();
    };
    return {
        invalidate: invalidate,
        open: function (schema, table, column) {
            target = { schema: schema, table: table, column: column };
            subject.value = 'column';
            mode('uses');
            dialog.showModal();
            dialog.scrollTop = 0;
            editor.parentElement.scrollTop = 0;
        }
    };
}
//# sourceMappingURL=impact-view.js.map