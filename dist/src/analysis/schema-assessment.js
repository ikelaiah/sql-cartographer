"use strict";
function comparisonChanges(review) {
    var items = [];
    for (const group of review.groups) {
        if (group.membership || group.issue || group.renamed) {
            items.push({ id: 'D' + (items.length + 1), group, verdict: group.membership || (group.renamed ? 'Renamed' : 'Unverified') });
        }
        for (const column of group.differences)
            items.push({ id: 'D' + (items.length + 1), group, column, verdict: column.verdict });
        for (const key of group.keyDifferences)
            items.push({ id: 'D' + (items.length + 1), group, key, verdict: key.verdict });
    }
    return items;
}
/* Bind to the original parser spans. Display labels and folded comparison
   names need not match the diagram's spelling or its internal IDs. */
function comparisonProposal(schema, review, items, item, revision) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    const group = item.group, old = group.before, column = item.column, rename = item.verdict === 'Renamed';
    if (review.blocked || !items.includes(item) || schema.text !== review.before.text)
        return 'Refresh and compare the current Before declaration.';
    if (!old || group.issue || item.key || (!rename && item.verdict !== 'Removed' && item.verdict !== 'Table removed')) {
        return 'Impact requires a verified removal or a confirmed table or column rename.';
    }
    var table = schema.entities.find(t => t.kind === 'table' && !t.unresolved && t.span.start === old.span.start);
    if (!table)
        return 'The Before table cannot be resolved in the diagram.';
    var original = column === null || column === void 0 ? void 0 : column.before;
    var field = table.columns.find(c => c.span.start === (original === null || original === void 0 ? void 0 : original.span.start));
    if (column && !field)
        return 'The Before column cannot be resolved in the diagram.';
    var dialect = review.before.dialect || 'tsql';
    var proposal = { revision, changeId: item.id, operation: rename ? 'rename' : 'drop', dialect, table,
        column: (_a = field === null || field === void 0 ? void 0 : field.name) !== null && _a !== void 0 ? _a : null, declaration: (original === null || original === void 0 ? void 0 : original.span) || old.span, excluded: [] };
    if (rename) {
        var span = ((_b = column === null || column === void 0 ? void 0 : column.after) === null || _b === void 0 ? void 0 : _b.span) || ((_c = group.after) === null || _c === void 0 ? void 0 : _c.nameSpan);
        if (!span)
            return 'Missing replacement name.';
        proposal.proposed = review.after.text.slice(span.start, span.end);
        if (!impactNewName(proposal.proposed, dialect))
            return 'This name is outside the impact identifier rules.';
    }
    for (const other of items) {
        if (other === item)
            continue;
        var name = ((_e = (_d = other.column) === null || _d === void 0 ? void 0 : _d.before) === null || _e === void 0 ? void 0 : _e.name) || ((_g = (_f = other.column) === null || _f === void 0 ? void 0 : _f.after) === null || _g === void 0 ? void 0 : _g.name) || ((_h = other.key) === null || _h === void 0 ? void 0 : _h.detail);
        proposal.excluded.push(other.id + ' · ' + other.group.name + (name ? ' · ' + name : '') + ' · ' + other.verdict);
    }
    if ((_j = column === null || column === void 0 ? void 0 : column.changes) === null || _j === void 0 ? void 0 : _j.length)
        proposal.excluded.unshift('Other changes on this column · ' + column.changes.map(c => c.attribute).join(', '));
    if ((original === null || original === void 0 ? void 0 : original.issue) || ((_k = column === null || column === void 0 ? void 0 : column.after) === null || _k === void 0 ? void 0 : _k.issue))
        proposal.excluded.unshift('Unverified column attributes');
    return proposal;
}
function comparisonCoverage(side) {
    return { columns: side.complete, keys: !!side.keysComplete, completeInventories: Array.from(side.completeSchemas, assessmentName),
        tables: side.tables.size, partialInventory: [...side.tables.values()].some(t => !side.completeSchemas.has(t.schema)) };
}
function partialComparison(review) {
    return !!review.counts.gaps || [review.before, review.after].some(side => !side.complete || !side.keysComplete || comparisonCoverage(side).partialInventory);
}
/* Export an allowlist of declaration facts. Raw snapshots, literal defaults,
   filenames, diagnostic messages and consumer documents stay in the tab. */
function comparisonAssessment(review, decisions, revision, impact) {
    var _a, _b;
    if (review.blocked)
        throw new Error('Resolve the blocked comparison before exporting.');
    function range(side, span) {
        return span ? { side, revision, start: span.start, end: span.end } : null;
    }
    function endpoint(side, table, column, keys) {
        if (!table)
            return null;
        return { table: assessmentName(table.name), tableRange: range(side, table.span),
            column: assessmentName(column === null || column === void 0 ? void 0 : column.name), ordinal: column === null || column === void 0 ? void 0 : column.ordinal, columnRange: range(side, column === null || column === void 0 ? void 0 : column.declaration),
            nameRange: range(side, column === null || column === void 0 ? void 0 : column.span), unverified: !!((column === null || column === void 0 ? void 0 : column.issue) || table.issue),
            keys: keys === null || keys === void 0 ? void 0 : keys.map(k => {
                var _a;
                return ({ kind: k.kind, origin: k.origin, name: assessmentName(k.name), columns: k.columns.map(assessmentName),
                    directions: k.directions, unique: k.unique, target: assessmentName(k.target), remote: (_a = k.remote) === null || _a === void 0 ? void 0 : _a.map(assessmentName),
                    implicit: k.implicit, onDelete: k.onDelete, onUpdate: k.onUpdate, deferral: k.deferral,
                    unverified: !!k.issue, range: range(side, k.span) });
            }) };
    }
    function decision(d) {
        return { from: assessmentName(d.from), to: assessmentName(d.to), column: assessmentName(d.column), replacement: assessmentName(d.replacement) };
    }
    var changes = comparisonChanges(review).map(function (item) {
        var _a, _b, _c;
        var { id, group, column, key, verdict } = item;
        var facets = (_a = column === null || column === void 0 ? void 0 : column.changes) === null || _a === void 0 ? void 0 : _a.map(c => {
            var _a, _b;
            return ({ attribute: c.attribute,
                before: c.before ? (c.attribute === 'Default' ? 'Present (redacted)' : c.before.value) : 'Unspecified',
                after: c.after ? (c.attribute === 'Default' ? 'Present (redacted)' : c.after.value) : 'Unspecified',
                beforeRange: range('Before', (_a = c.before) === null || _a === void 0 ? void 0 : _a.span), afterRange: range('After', (_b = c.after) === null || _b === void 0 ? void 0 : _b.span) });
        });
        return { id, kind: column ? 'Column' : key ? (key.before[0] || key.after[0]).kind : 'Table', verdict,
            before: endpoint('Before', group.before, column === null || column === void 0 ? void 0 : column.before, key === null || key === void 0 ? void 0 : key.before),
            after: endpoint('After', group.after, column === null || column === void 0 ? void 0 : column.after, key === null || key === void 0 ? void 0 : key.after), facets,
            detail: (key === null || key === void 0 ? void 0 : key.verdict) === 'Review' ? 'Unverified key coverage' : key === null || key === void 0 ? void 0 : key.detail,
            unverified: !!(group.issue || ((_b = column === null || column === void 0 ? void 0 : column.before) === null || _b === void 0 ? void 0 : _b.issue) || ((_c = column === null || column === void 0 ? void 0 : column.after) === null || _c === void 0 ? void 0 : _c.issue) ||
                ['Review', 'Case conflict', 'Only in Before', 'Only in After'].includes(verdict)) };
    });
    return { format: 'sql-cartographer-comparison', version: 1, revision, direction: 'Before → After', scope: 'Full comparison · Same database',
        dialect: review.before.dialect, completion: partialComparison(review) ? 'partial' : 'complete',
        coverage: { before: comparisonCoverage(review.before), after: comparisonCoverage(review.after) }, counts: review.counts,
        decisions: { confirmed: decisions.confirmed.map(decision), rejected: decisions.rejected.map(decision) }, changes,
        impact: (impact === null || impact === void 0 ? void 0 : impact.revision) === revision ? Object.assign(Object.assign({}, impact), { scope: 'Selected change only · Before with unchanged consumers', excluded: changes.filter(c => c.id !== impact.changeId).map(c => c.id), excludedFacets: ((_b = (_a = changes.find(c => c.id === impact.changeId)) === null || _a === void 0 ? void 0 : _a.facets) === null || _b === void 0 ? void 0 : _b.map(c => c.attribute)) || [] }) : null,
        limitations: ['Supplied declarations and confirmed coverage only. No combined After assessment.',
            'Ranges are zero-based UTF-16 offsets with exclusive ends. Missing declarations have no token range.',
            'Names may be sensitive. Unsafe names and default literals are omitted.'] };
}
function comparisonMarkdown(report) {
    var _a, _b, _c, _d, _e;
    var lines = ['# Schema comparison', '', report.direction + ' · ' + report.dialect + ' · ' + report.completion + ' · revision ' + report.revision,
        report.scope, '', ...report.limitations, '', '## Coverage and counts', ''];
    for (const [side, coverage] of Object.entries(report.coverage)) {
        lines.push('- ' + side + ' · ' + coverage.tables + ' tables · columns ' + coverage.columns + ' · keys ' + coverage.keys +
            ' · complete inventories ' + (coverage.completeInventories.join(', ') || 'none'));
    }
    for (const [name, total] of Object.entries(report.counts))
        lines.push('- ' + name + ' · ' + total);
    lines.push('', '## Decisions', '');
    for (const [action, items] of Object.entries(report.decisions)) {
        for (const d of items)
            lines.push('- ' + action + ' · ' + d.from + (d.column ? '.' + d.column : '') + ' → ' + d.to + (d.replacement ? '.' + d.replacement : ''));
    }
    if (report.impact)
        lines.push('', '## Selected change only', '', report.impact.changeId + ' · ' + report.impact.operation, '', '```json', JSON.stringify(report.impact, null, 2), '```');
    lines.push('', '## Differences', '');
    for (const c of report.changes) {
        lines.push('### ' + c.id + ' · ' + c.kind + ' · ' + c.verdict + (c.unverified ? ' · Unverified' : ''), '');
        for (const [side, entry] of [['Before', c.before], ['After', c.after]]) {
            var span = (entry === null || entry === void 0 ? void 0 : entry.columnRange) || (entry === null || entry === void 0 ? void 0 : entry.tableRange);
            lines.push('- ' + side + ' · ' + (entry ? entry.table + (entry.column ? '.' + entry.column : '') : 'No declaration') +
                (span ? ' · [' + span.start + ', ' + span.end + ')' : ''));
        }
        if (c.detail)
            lines.push('- ' + c.detail);
        for (const f of c.facets || [])
            lines.push('- ' + f.attribute + ' · ' + f.before + ' → ' + f.after);
        if (((_a = c.facets) === null || _a === void 0 ? void 0 : _a.length) || ((_b = c.before) === null || _b === void 0 ? void 0 : _b.keys) || ((_c = c.after) === null || _c === void 0 ? void 0 : _c.keys)) {
            lines.push('', '```json', JSON.stringify({ before: (_d = c.before) === null || _d === void 0 ? void 0 : _d.keys, after: (_e = c.after) === null || _e === void 0 ? void 0 : _e.keys, facets: c.facets }, null, 2), '```');
        }
        lines.push('');
    }
    return lines.join('\n');
}
//# sourceMappingURL=schema-assessment.js.map