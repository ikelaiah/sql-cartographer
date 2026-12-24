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
    var filter = get('search');
    var pager = get('page');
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
    var selected;
    var previousDialect = '';
    var summaryResult;
    var resume;
    function lockSelection(locked) {
        for (const id of ['subject', 'uses', 'drop', 'rename', 'discard', 'dialect', 'confirm', 'name']) {
            get(id).disabled = locked;
        }
        get('selected').hidden = !locked;
        get('modes').hidden = locked && !!((selected === null || selected === void 0 ? void 0 : selected.reduction) || (selected === null || selected === void 0 ? void 0 : selected.nullability) || (selected === null || selected === void 0 ? void 0 : selected.numeric) || (selected === null || selected === void 0 ? void 0 : selected.key));
        get('back').textContent = locked ? 'Back to comparison' : 'Back to diagram';
    }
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
        summaryResult = undefined;
        reviewed = false;
        finish();
        trigger = null;
        backToResults();
        get('tools').hidden = true;
        get('json').onclick = get('markdown').onclick = null;
        get('export').open = false;
        get('export-status').textContent = '';
        get('list').onclick = get('graph').onclick = filter.oninput = null;
        filter.value = '';
        pager.replaceChildren();
        output.replaceChildren();
        output.parentElement.scrollTop = 0;
        lineStarts.clear();
        inventory();
        var pending = attachments.some(function (f) { return f.state === 'Reading'; });
        var empty = !editor.value.trim() && !attachments.length;
        const declarationOnly = empty && ((selected === null || selected === void 0 ? void 0 : selected.reduction) || (selected === null || selected === void 0 ? void 0 : selected.nullability) || (selected === null || selected === void 0 ? void 0 : selected.numeric) || (selected === null || selected === void 0 ? void 0 : selected.key));
        var ddlConsumers = target === null || target === void 0 ? void 0 : target.schema.entities.some(function (e) {
            return e.kind === 'view' || e.keys.some(function (k) { return k.kind === 'fk'; });
        });
        var renaming = operation === 'rename';
        var valid = !renaming || !!impactNewName(proposedName.value, profile());
        proposedName.setAttribute('aria-invalid', String(!valid && !!proposedName.value));
        confirmed.disabled = !!selected || !valid;
        get('support').textContent = profile() === 'tsql' ? defaultSupport :
            'Use schema-qualified names. Procedure calls, RDL, catalogue evidence and foreign keys require T-SQL.';
        get('name-help').textContent = (!valid && proposedName.value ? 'Invalid name. ' : '') + 'Enter one name without the schema. Use ' +
            (profile() === 'tsql' ? 'brackets' : 'double quotes') + ' for reserved words. SQL stays unchanged.';
        var reason = profile() !== 'tsql' && metadata ? 'Remove the catalogue to check this dialect. Synonyms require T-SQL.' :
            scope.value !== 'current' ? 'Confirm that the SQL uses the same database as the DDL before binding names.' :
                pending || readingCatalogue ? 'Reading local files…' : catalogueError ? catalogueError :
                    !valid ? 'Enter one valid name without the schema.' :
                        renaming && !confirmed.checked ? 'Confirm the proposed name before checking the rename.' :
                            !ddlConsumers && empty && !declarationOnly ? 'No consumer SQL supplied. Paste SQL or add SQL or RDL files.' :
                                !ddlConsumers && !empty && !sources().length ? 'No readable files. Retry or remove failed inputs.' : '';
        run.disabled = !!reason;
        status.textContent = reason || message || (declarationOnly ? 'No consumer SQL supplied. Check the declaration alone or add SQL and reports.' :
            empty ? 'No consumer SQL supplied. You can check declarations in the DDL.' : 'Ready to check the supplied inputs.');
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
        var failed = attachments.filter(function (f) { return f.state === 'Failed'; });
        if (failed.length) {
            inputs = inputs.concat(failed);
            result = Object.assign(Object.assign({}, result), { coverage: result.coverage.concat(failed.map(function (f) {
                    return { sourceId: f.id, status: 'Unresolved' };
                })), gaps: result.gaps.concat(failed.map(function (f) {
                    return { sourceId: f.id, span: { start: 0, end: 0 }, reason: sourceLabel(f) + ' could not be read.' };
                })) });
        }
        var byId = new Map(inputs.map(function (s) { return [s.id, s]; }));
        var statements = result.findings.filter(function (f) { return f.distance === 1; });
        var downstream = result.findings.filter(function (f) { return (f.distance || 0) > 1; });
        var constraints = result.findings.filter(function (f) { return !!f.constraint; }).length;
        var total = statements.reduce(function (n, f) { return n + f.references.length; }, 0);
        var count = statements.length;
        var gaps = result.gaps.length;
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
        }
        status.textContent = summary + (constraints ? ' · ' + constraints + ' foreign key' + (constraints === 1 ? '' : 's') : '') +
            (downstream.length ? ' · ' + downstream.length + ' downstream' : '') + ' · ' + gaps + ' unknown' + (gaps === 1 ? '' : 's');
        const keySources = (selected === null || selected === void 0 ? void 0 : selected.key) ? {
            Before: { id: IMPACT_DDL_ID, name: 'Before', text: selected.key.before.text },
            After: { id: IMPACT_DDL_ID, name: 'After', text: selected.key.after.text }
        } : undefined;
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
            chunks(parent, refs, 'References', function (parent, refs) {
                for (const ref of refs) {
                    if (ref.change) {
                        var detail = add(parent, 'div', '');
                        detail.className = 'impact-comparison';
                        add(detail, 'strong', ref.change.verdict);
                        detail.append(' · ' + ref.change.before + ' → ' + ref.change.after);
                    }
                    locationButton(parent, source, ref, ref.role + (ref.mapped && ref.column ? ' · ' + ref.column : ''));
                    if (ref.nullUse && ref.nullUse.kind !== 'Omitted')
                        locationButton(parent, source, ref.nullUse, ref.nullUse.kind);
                    if (ref.output && ref.mapped)
                        locationButton(parent, source, ref.output, 'Output · ' + ref.output.name);
                }
            });
            if ('joinKey' in item && item.joinKey && keySources) {
                for (const on of item.joinKey.equalities)
                    locationButton(parent, source, on, 'ON equality');
                for (const [side, proof] of [['Before', item.joinKey.before], ['After', item.joinKey.after]]) {
                    const ddl = keySources[side];
                    if (proof.unique)
                        locationButton(parent, ddl, proof.unique, side + ' uniqueness');
                    if (proof.foreign)
                        locationButton(parent, ddl, proof.foreign, side + ' relationship');
                }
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
        // Limit every expandable collection, including an individual very long
        // statement or a path with hundreds of alternate predecessors.
        function chunks(parent, items, label, renderPage) {
            if (items.length <= IMPACT_PAGE_SIZE) {
                renderPage(parent, items, 0);
                return;
            }
            var controls = add(parent, 'div', '');
            controls.className = 'impact-actions';
            var part = add(parent, 'div', '');
            function show(start) {
                part.replaceChildren();
                controls.replaceChildren();
                var end = Math.min(start + IMPACT_PAGE_SIZE, items.length);
                var info = add(controls, 'span', label + ' ' + (start + 1) + '–' + end + ' of ' + items.length);
                info.tabIndex = -1;
                action(controls, 'Previous', function () { show(start - IMPACT_PAGE_SIZE); }).disabled = start === 0;
                action(controls, 'Next', function () { show(end); }).disabled = end === items.length;
                renderPage(part, items.slice(start, end), start);
                if (controls.isConnected)
                    info.focus();
            }
            show(0);
        }
        function paths(card, finding, index) {
            var links = lookup.incoming[index].filter(function (edge) { return edge.from !== IMPACT_ROOT; });
            chunks(card, links, 'Paths', function (box, part, start) {
                for (const [i, link] of part.entries()) {
                    const path = add(box, 'details', '');
                    path.className = 'impact-path';
                    var parent = result.findings[link.from];
                    var label = parent.distance >= finding.distance ? 'Also reached' : start + i ? 'Alternate path' : 'Trace path';
                    add(path, 'summary', label + ' via ' + title(parent));
                    path.ontoggle = function () {
                        if (!path.open || path.querySelector('ol'))
                            return;
                        chunks(path, impactRoute(lookup, link), 'Steps', function (container, hops, offset) {
                            var steps = add(container, 'ol', '');
                            steps.start = offset + 1;
                            for (const hop of hops) {
                                var item = result.findings[hop.to];
                                var row = add(steps, 'li', '');
                                add(row, 'strong', title(item));
                                if (item.name)
                                    add(row, 'div', sourceInfo(item)).className = 'impact-source';
                                locations(row, item, hop.references);
                            }
                        });
                    };
                }
            });
        }
        function findingCard(finding, index) {
            var _a, _b;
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
            if (((_a = finding.joinKey) === null || _a === void 0 ? void 0 : _a.bound) === 'lost' || ((_b = finding.joinKey) === null || _b === void 0 ? void 0 : _b.relationship) === 'lost')
                card.className = 'impact-warning';
            const warnWrite = checked && checked.attribute !== 'Key' && (checked.attribute !== 'Numeric' || checked.rangeReduced || checked.scaleReduced);
            if (warnWrite && finding.references.some(r => r.role === 'Insert' || r.role === 'Update' || r.role === 'Omitted column'))
                card.className = 'impact-warning';
            var reason = checked ? columnReason(finding, assessment) : finding.effect === 'comparison' ? '' : finding.effect === 'retained' ?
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
            paths(card, finding, index);
            return card;
        }
        var lookup = impactIndex(result);
        const assessment = selected ? { narrowing: narrowingAssessment(selected, result),
            nullability: nullabilityAssessment(selected, result), numeric: numericAssessment(selected, result), key: keyAssessment(selected, result) } : {};
        const checked = assessment.narrowing || assessment.nullability || assessment.numeric || assessment.key;
        if ((checked === null || checked === void 0 ? void 0 : checked.consumerCoverage) === 'unsupplied')
            status.textContent = 'Declaration checked · No consumer SQL supplied. Consumer coverage is unknown.';
        if (selected) {
            summaryResult = Object.assign({ revision: selected.revision, changeId: selected.changeId, operation: selected.operation, impactRevision: revision, counts: lookup.counts }, assessment);
        }
        var graph = false, listPage = 0;
        var route = [];
        var pages = [0];
        var rows = lookup.order.concat(result.gaps.map(function (_, i) { return -1 - i; }));
        var labels = new Map();
        for (const row of rows) {
            var f = result.findings[row];
            var gap = result.gaps[-row - 1];
            var label = f ? [title(f), sourceInfo(f), f.effect, f.kind, columnReason(f, assessment),
                f.references.map(function (r) { var _a, _b; return [r.role, r.column, (_a = r.output) === null || _a === void 0 ? void 0 : _a.name, (_b = r.change) === null || _b === void 0 ? void 0 : _b.verdict].join(' '); }).join(' ')] :
                [sourceLabel(byId.get(gap.sourceId)), gap.reason];
            labels.set(row, label.join(' ').toLowerCase());
        }
        function gapCard(gap) {
            var source = byId.get(gap.sourceId);
            var card = add(output, 'article', '');
            add(card, 'strong', sourceLabel(source));
            add(card, 'p', gap.reason);
            if (gap.command)
                locations(card, gap, [Object.assign(Object.assign({}, gap.span), { role: 'Command' })]);
            else if (gap.span.end > gap.span.start)
                locationButton(card, source, gap.span);
        }
        function listView() {
            var query = filter.value.trim().toLowerCase();
            var matches = query ? rows.filter(function (row) { return labels.get(row).includes(query); }) : rows;
            var offset = pageControls(matches.length, listPage, function (n) { listPage = n; });
            if (!matches.length && query)
                add(output, 'p', 'No matching findings. Clear the search to see all results.');
            var heading = '';
            for (const row of matches.slice(offset, offset + IMPACT_PAGE_SIZE)) {
                var f = result.findings[row];
                var group = !f ? (result.rename ? 'Untested references' : 'Unknown dependencies') + ' · ' + gaps :
                    f.constraint ? 'Declared foreign keys · ' + constraints :
                        f.distance === 1 ? (result.rename ? 'Name comparisons · ' : 'Direct · ') + count : 'Downstream · ' + downstream.length;
                if (group !== heading) {
                    add(output, 'h3', group);
                    heading = group;
                }
                if (!f) {
                    gapCard(result.gaps[-row - 1]);
                    continue;
                }
                var card = findingCard(f, row);
                if (lookup.children.has(row) || f.distance > 1) {
                    action(card, 'Show in graph', function () {
                        route = impactRoute(lookup, lookup.incoming[row][0]);
                        pages = route.map(function (edge) { return Math.floor(lookup.children.get(edge.from).indexOf(edge) / IMPACT_PAGE_SIZE); });
                        pages.push(0);
                        graph = true;
                        draw(true);
                    }).classList.add('impact-jump');
                }
            }
        }
        function graphView() {
            var _a;
            var focus = route.length ? route[route.length - 1].to : IMPACT_ROOT;
            var edges = lookup.children.get(focus) || [];
            var offset = pageControls(edges.length, pages[route.length], function (n) { pages[route.length] = n; });
            var tree = add(output, 'div', '');
            tree.className = 'impact-tree';
            add(tree, 'p', 'Direction · Target → consumer. ' + lookup.counts.findings + ' findings in total. Gaps appear only in the list.');
            function back(depth) {
                route.length = depth;
                pages.length = depth + 1;
                draw(true);
            }
            var root = action(tree, get('target').textContent, function () { back(0); });
            root.classList.add('impact-node');
            if (!route.length)
                root.setAttribute('aria-current', 'step');
            var start = Math.max(0, route.length - IMPACT_PAGE_SIZE);
            if (start)
                action(tree, 'Back ' + IMPACT_PAGE_SIZE + ' steps · ' + start + ' earlier', function () { back(start); });
            for (const [i, edge] of route.slice(start).entries()) {
                var node = action(tree, '↓ ' + (start + i + 1) + ' · ' + title(result.findings[edge.to]), function () { back(start + i + 1); });
                node.classList.add('impact-node', 'impact-edge');
                if (edge.to === focus)
                    node.setAttribute('aria-current', 'step');
            }
            if (route.length) {
                var last = route[route.length - 1];
                var selected = add(tree, 'article', '');
                add(selected, 'strong', last.id + ' · ' + sourceInfo(result.findings[focus]));
                locations(selected, result.findings[focus], last.references);
            }
            var branches = add(tree, 'ul', '');
            branches.setAttribute('aria-label', 'Consumers of the selected node');
            for (const edge of edges.slice(offset, offset + IMPACT_PAGE_SIZE)) {
                var item = add(branches, 'li', '');
                item.className = 'impact-edge';
                const child = result.findings[edge.to];
                const cycle = route.findIndex(function (step) { return step.to === edge.to; });
                var button = action(item, title(child), function () {
                    if (cycle >= 0) {
                        back(cycle + 1);
                        return;
                    }
                    route.push(edge);
                    pages.push(0);
                    draw(true);
                });
                button.classList.add('impact-node');
                add(button, 'span', edge.id + ' · ' + edge.references[0].role + ' · ' +
                    (cycle >= 0 ? 'Return to step ' + (cycle + 1) : (((_a = lookup.children.get(edge.to)) === null || _a === void 0 ? void 0 : _a.length) || 0) + ' further'));
            }
        }
        function pageControls(size, page, change) {
            var offset = page * IMPACT_PAGE_SIZE;
            var end = Math.min(offset + IMPACT_PAGE_SIZE, size);
            var empty = graph ? 'No further established consumers.' : '0 results';
            var detail = add(pager, 'span', size ? (graph ? 'Next steps · ' : '') + (offset + 1) + '–' + end + ' of ' + size +
                (size > end ? ' · ' + (size - end) + ' more' : '') : empty);
            detail.setAttribute('role', 'status');
            if (size > IMPACT_PAGE_SIZE) {
                var prev = action(pager, 'Previous', function () { change(page - 1); draw(true); });
                var next = action(pager, 'Next', function () { change(page + 1); draw(true); });
                prev.disabled = page === 0;
                next.disabled = end === size;
            }
            return offset;
        }
        function draw(focus = false) {
            if (job !== revision)
                return;
            output.replaceChildren();
            pager.replaceChildren();
            filter.hidden = graph;
            get('graph').setAttribute('aria-pressed', String(graph));
            get('list').setAttribute('aria-pressed', String(!graph));
            if (result.rename) {
                add(output, 'div', result.rename.before + ' → ' + result.rename.after).className = 'impact-transition';
                locationButton(output, byId.get(IMPACT_DDL_ID), result.rename.declaration, 'Original declaration');
            }
            if (!inputs.some(function (s) { return s.id >= 0; }))
                add(output, 'p', checked ?
                    assessment.key ? 'Add SQL to check exact equality joins.' : 'Add SQL or reports to investigate writers and readers.' : 'DDL only. No separate consumer files checked.');
            if (gaps)
                add(output, 'p', 'Coverage is incomplete. Unchecked SQL may contain other uses.');
            if (graph)
                graphView();
            else
                listView();
            if (focus) {
                var selected = output.querySelector('[aria-current="step"]');
                output.parentElement.scrollTop = 0;
                (selected || get('list')).focus();
            }
        }
        var job = revision;
        function save(markdown) {
            if (!target || job !== revision || !reviewed || !dialog.open)
                return;
            var report = buildImpactAssessment(result, lookup, Object.assign(Object.assign({ operation: operation, dialect: profile() }, assessment), { table: target.table.name, column: subject.value === 'table' ? null : target.column, catalogue: !!metadata }));
            var text = markdown ? impactMarkdown(report) : JSON.stringify(report, null, 2);
            var anchor = document.createElement('a');
            var href = URL.createObjectURL(new Blob([text], { type: markdown ? 'text/markdown;charset=utf-8' : 'application/json' }));
            try {
                anchor.href = href;
                anchor.download = 'sql-cartographer-impact.' + (markdown ? 'md' : 'json');
                document.body.appendChild(anchor);
                anchor.click();
                get('export-status').textContent = 'Full ' + (markdown ? 'Markdown' : 'JSON') + ' download requested.';
            }
            finally {
                anchor.remove();
                window.setTimeout(function () { URL.revokeObjectURL(href); }, 1000);
            }
        }
        get('json').onclick = function () { save(false); };
        get('markdown').onclick = function () { save(true); };
        get('tools').hidden = false;
        get('graph').onclick = function () { graph = true; draw(); };
        get('list').onclick = function () { graph = false; draw(); };
        filter.oninput = function () { listPage = 0; draw(); };
        draw();
    }
    function check() {
        reset();
        if (run.disabled || !target)
            return;
        var inputs = sources();
        var search = analyseImpact(target.schema, target.table.id, subject.value === 'table' ? null : target.column, inputs, operation === 'drop', metadata === null || metadata === void 0 ? void 0 : metadata.catalogue, { dialect: profile(), nullability: operation === 'nullability', key: selected === null || selected === void 0 ? void 0 : selected.key,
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
            // Avoid paying the nested timer delay for every small binding batch.
            var deadline = performance.now() + 8;
            do {
                var step = search.next();
                if (step.done) {
                    render(step.value, inputs.concat(ddl));
                    return;
                }
            } while (performance.now() < deadline);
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
        if (selected) {
            dialect.value = previousDialect;
            lockSelection(false);
            get('selected').replaceChildren();
            clearProposal();
            selected = undefined;
            resume = undefined;
        }
        catalogueRevision++;
        readingCatalogue = false;
        attachments = attachments.filter(f => f.state !== 'Reading');
        target = null;
        if (dialog.open)
            dialog.close();
        reset();
    }
    function leave() {
        var callback = resume, summary = summaryResult;
        invalidate();
        callback === null || callback === void 0 ? void 0 : callback(summary);
    }
    get('back').onclick = leave;
    get('return').onclick = backToResults;
    dialog.oncancel = function (event) {
        if (!evidence.hidden) {
            event.preventDefault();
            backToResults();
        }
        else
            leave();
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
    dialect.onchange = scope.onchange = function () { if (!selected)
        confirmed.checked = false; reset(); };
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
        if (!selected)
            clearProposal();
        catalogue.value = '';
        updateCatalogue();
        editor.focus();
    };
    return {
        invalidate: invalidate,
        investigate: function (schema, proposal, after, back) {
            var _a;
            previousDialect = dialect.value;
            selected = proposal;
            resume = back;
            target = { schema: schema, table: proposal.table, column: proposal.column || '' };
            subject.value = proposal.column === null ? 'table' : 'column';
            dialect.value = proposal.dialect;
            mode(proposal.operation);
            proposedName.value = proposal.proposed || '';
            confirmed.checked = !!proposal.proposed;
            lockSelection(true);
            var note = get('selected');
            note.replaceChildren();
            if (proposal.key) {
                const key = keyDescriptionLines(proposal.key);
                const panel = add(note, 'div', '');
                panel.className = 'impact-change';
                add(panel, 'strong', 'Key guarantees · ' + proposal.table.name);
                for (const line of key.lines)
                    add(panel, 'div', line);
                add(panel, 'div', key.warning);
                const links = add(panel, 'div', '');
                links.className = 'impact-actions';
                for (const [side, value, support, text] of [['Before', key.before, key.support.before, schema.text],
                    ['After', key.after, key.support.after, after]]) {
                    const source = { id: IMPACT_DDL_ID, name: side, text };
                    if (value)
                        locationButton(links, source, value.span, side + ' declaration');
                    if (support && support.span.start !== (value === null || value === void 0 ? void 0 : value.span.start))
                        locationButton(links, source, support.span, side + ' support');
                }
            }
            const change = proposal.reduction || proposal.nullability || proposal.numeric;
            if (change) {
                const panel = add(note, 'div', '');
                panel.className = 'impact-change';
                const length = change.attribute === 'Length';
                const heading = length ? 'Maximum length reduced · VARCHAR(' + change.before.value + ') → VARCHAR(' + change.after.value + ')' :
                    (change.attribute === 'Numeric' ? 'Numeric capacity' : 'Nullability') + ' · ' + change.before.value + ' → ' + change.after.value;
                add(panel, 'strong', heading);
                if (change.attribute === 'Numeric') {
                    for (const detail of numericDetails(change))
                        add(panel, 'div', detail);
                }
                add(panel, 'div', change.warning);
                if (change.attribute === 'Nullability')
                    add(panel, 'div', 'Default · ' + change.defaultKind);
                const limits = add(panel, 'div', '');
                limits.className = 'impact-actions';
                const unit = length ? ' ' + change.unit : '';
                locationButton(limits, { id: IMPACT_DDL_ID, name: 'Before', text: schema.text }, length ? change.before : change.before.span, 'Before · ' + change.before.value + unit);
                locationButton(limits, { id: IMPACT_DDL_ID, name: 'After', text: after }, length ? change.after : change.after.span, 'After · ' + change.after.value + unit);
            }
            add(note, 'strong', 'Selected change only · ' + proposal.changeId + ' · Before revision ' + proposal.revision);
            add(note, 'div', 'Checks unchanged consumers against this operation on Before. The combined After schema is not assessed.');
            if (proposal.excluded.length) {
                var details = add(note, 'details', '');
                add(details, 'summary', 'Excluded differences (' + proposal.excluded.length + ')');
                for (const text of proposal.excluded.slice(0, 25))
                    add(details, 'div', text);
                if (proposal.excluded.length > 25)
                    add(details, 'div', 'See the comparison for the remaining differences.');
            }
            reset();
            dialog.showModal();
            dialog.scrollTop = 0;
            if (change || proposal.key)
                (_a = note.querySelector('button')) === null || _a === void 0 ? void 0 : _a.focus({ preventScroll: true });
            else
                editor.focus({ preventScroll: true });
        },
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