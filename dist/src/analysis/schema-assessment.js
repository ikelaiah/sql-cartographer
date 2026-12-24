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
function lengthReduction(group, column, dialect) {
    var _a, _b, _c, _d;
    const a = column.before, b = column.after;
    if (!((_a = column.changes) === null || _a === void 0 ? void 0 : _a.some(c => c.attribute === 'Length')))
        return 'Impact is unavailable for these column changes.';
    if (!a || !b || a.issue || b.issue || group.renamed || a.name !== b.name || ((_b = column.changes) === null || _b === void 0 ? void 0 : _b.length) !== 1 ||
        ((_c = a.facts.Type) === null || _c === void 0 ? void 0 : _c.value) !== 'VARCHAR' || ((_d = b.facts.Type) === null || _d === void 0 ? void 0 : _d.value) !== 'VARCHAR') {
        return 'Choose a verified VARCHAR length reduction with no rename or other edits to this column.';
    }
    if (dialect === 'sqlite')
        return 'SQLite does not enforce a VARCHAR length from this declaration.';
    if (dialect !== 'tsql')
        return 'Length impact is available for T-SQL VARCHAR only.';
    const old = a.facts.Length, next = b.facts.Length;
    const valid = (fact) => /^[1-9]\d{0,3}$/.test(fact.value) && Number(fact.value) <= 8000;
    if (!old || !next || !valid(old) || !valid(next))
        return 'Both VARCHAR lengths must be explicit numbers from 1 to 8000.';
    const before = Number(old.value), after = Number(next.value);
    if (after >= before)
        return 'Only a decrease in the declared byte limit can start this check.';
    const range = before === after + 1 ? String(before) : (after + 1) + '–' + before;
    return { attribute: 'Length', type: 'VARCHAR', unit: 'bytes', before: Object.assign(Object.assign({}, old.span), { value: before }), after: Object.assign(Object.assign({}, next.span), { value: after }),
        warning: 'Values requiring ' + range + ' bytes could exceed the new limit. Check stored values and incoming writes. No rows were inspected.' };
}
function nullabilityChange(group, column, dialect) {
    var _a, _b, _c;
    const a = column.before, b = column.after;
    if (dialect !== 'tsql')
        return 'Nullability impact is available for T-SQL only.';
    if (!a || !b || a.issue || b.issue || group.renamed || a.name !== b.name || ((_a = column.changes) === null || _a === void 0 ? void 0 : _a.length) !== 1) {
        return 'Choose a verified nullability change with no rename or other edits to this column.';
    }
    const before = a.facts.Nullability, after = b.facts.Nullability;
    if (!before || !after)
        return 'Declare NULL or NOT NULL explicitly in both snapshots. Omission depends on database settings.';
    if (a.facts.Identity || b.facts.Identity || a.facts.Generated || b.facts.Generated || ((_b = a.facts.Type) === null || _b === void 0 ? void 0 : _b.value) === 'TIMESTAMP') {
        return 'Generated and identity columns need independent review.';
    }
    const keyed = (t) => t.keys.some(k => k.issue ||
        (k.kind !== 'Index' || k.unique) && k.columns.some(c => c.toUpperCase() === a.name.toUpperCase()));
    if (a.primary || b.primary || !group.before || !group.after || keyed(group.before) || keyed(group.after)) {
        return 'Choose a non-key column with unambiguous key declarations in both snapshots.';
    }
    const value = (_c = b.facts.Default) === null || _c === void 0 ? void 0 : _c.value;
    return { attribute: 'Nullability', before, after, defaultKind: value === undefined ? 'absent' : value === 'NULL' ? 'NULL' : 'non-null literal',
        warning: after.value === 'NOT NULL' ? 'Check stored NULLs and incoming writes. Existing rows were not inspected.' :
            'Future values may be NULL. Review comparisons, counts and outputs. No row changes are assumed.' };
}
function assessmentScope(selected, result) {
    return { changeId: selected.changeId, revision: selected.revision, excluded: selected.excludedIds,
        consumerCoverage: !result.coverage.length ? 'unsupplied' : result.gaps.length ? 'partial' : 'checked' };
}
function nullabilityAssessment(selected, result) {
    if (!selected.nullability)
        return undefined;
    return Object.assign(Object.assign(Object.assign({}, assessmentScope(selected, result)), selected.nullability), { scope: 'Selected nullability only · Before with unchanged consumers' });
}
function narrowingAssessment(selected, result) {
    if (!selected.reduction)
        return undefined;
    return Object.assign(Object.assign(Object.assign({}, assessmentScope(selected, result)), selected.reduction), { scope: 'Selected length only · Before with unchanged consumers' });
}
/* Bind to the original parser spans. Display labels and folded comparison
   names need not match the diagram's spelling or its internal IDs. */
function comparisonProposal(schema, review, items, item, revision) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    const group = item.group, old = group.before, column = item.column, rename = item.verdict === 'Renamed';
    if (review.blocked || !items.includes(item) || schema.text !== review.before.text)
        return 'Refresh and compare the current Before declaration.';
    const modified = column && item.verdict === 'Modified';
    if (!old || group.issue || item.key || (!modified && !rename && item.verdict !== 'Removed' && item.verdict !== 'Table removed')) {
        return 'Choose a verified removal, confirmed rename or supported T-SQL length or nullability change.';
    }
    var table = schema.entities.find(t => t.kind === 'table' && !t.unresolved && t.span.start === old.span.start);
    if (!table)
        return 'The Before table cannot be resolved in the diagram.';
    var original = column === null || column === void 0 ? void 0 : column.before;
    var field = table.columns.find(c => c.span.start === (original === null || original === void 0 ? void 0 : original.span.start));
    if (column && !field)
        return 'The Before column cannot be resolved in the diagram.';
    var dialect = review.before.dialect || 'tsql';
    const nullEdit = modified && ((_a = column.changes) === null || _a === void 0 ? void 0 : _a.length) === 1 && column.changes[0].attribute === 'Nullability';
    const nullability = nullEdit ? nullabilityChange(group, column, dialect) : undefined;
    if (typeof nullability === 'string')
        return nullability;
    const reduction = modified && !nullEdit ? lengthReduction(group, column, dialect) : undefined;
    if (typeof reduction === 'string')
        return reduction;
    var proposal = { revision, changeId: item.id, operation: nullability ? 'nullability' : reduction ? 'narrow' : rename ? 'rename' : 'drop', dialect, table,
        column: (_b = field === null || field === void 0 ? void 0 : field.name) !== null && _b !== void 0 ? _b : null, declaration: (original === null || original === void 0 ? void 0 : original.span) || old.span, excluded: [], excludedIds: [], reduction, nullability };
    if (rename) {
        var span = ((_c = column === null || column === void 0 ? void 0 : column.after) === null || _c === void 0 ? void 0 : _c.span) || ((_d = group.after) === null || _d === void 0 ? void 0 : _d.nameSpan);
        if (!span)
            return 'Missing replacement name.';
        proposal.proposed = review.after.text.slice(span.start, span.end);
        if (!impactNewName(proposal.proposed, dialect))
            return 'This name is outside the impact identifier rules.';
    }
    for (const other of items) {
        if (other === item)
            continue;
        proposal.excludedIds.push(other.id);
        var name = ((_f = (_e = other.column) === null || _e === void 0 ? void 0 : _e.before) === null || _f === void 0 ? void 0 : _f.name) || ((_h = (_g = other.column) === null || _g === void 0 ? void 0 : _g.after) === null || _h === void 0 ? void 0 : _h.name) || ((_j = other.key) === null || _j === void 0 ? void 0 : _j.detail);
        proposal.excluded.push(other.id + ' · ' + other.group.name + (name ? ' · ' + name : '') + ' · ' + other.verdict);
    }
    if (!modified && ((_k = column === null || column === void 0 ? void 0 : column.changes) === null || _k === void 0 ? void 0 : _k.length))
        proposal.excluded.unshift('Other changes on this column · ' + column.changes.map(c => c.attribute).join(', '));
    if ((original === null || original === void 0 ? void 0 : original.issue) || ((_l = column === null || column === void 0 ? void 0 : column.after) === null || _l === void 0 ? void 0 : _l.issue))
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
    const current = (impact === null || impact === void 0 ? void 0 : impact.revision) === revision ? impact : undefined;
    const checked = (current === null || current === void 0 ? void 0 : current.narrowing) || (current === null || current === void 0 ? void 0 : current.nullability);
    return { format: 'sql-cartographer-comparison', version: checked ? 2 : 1, revision, direction: 'Before → After', scope: 'Full comparison · Same database',
        dialect: review.before.dialect, completion: partialComparison(review) ? 'partial' : 'complete',
        coverage: { before: comparisonCoverage(review.before), after: comparisonCoverage(review.after) }, counts: review.counts,
        decisions: { confirmed: decisions.confirmed.map(decision), rejected: decisions.rejected.map(decision) }, changes,
        impact: current ? Object.assign(Object.assign({}, current), { scope: 'Selected change only · Before with unchanged consumers', excluded: changes.filter(c => c.id !== current.changeId).map(c => c.id), excludedFacets: ((_b = (_a = changes.find(c => c.id === current.changeId)) === null || _a === void 0 ? void 0 : _a.facets) === null || _b === void 0 ? void 0 : _b.map(c => c.attribute).filter(attribute => attribute !== (checked === null || checked === void 0 ? void 0 : checked.attribute))) || [] }) : null,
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