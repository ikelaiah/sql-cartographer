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
    if (dialect === 'db2')
        return 'Db2 string units are unresolved. Check the edition and string unit settings.';
    if (dialect !== 'tsql' && dialect !== 'postgres')
        return 'Unsupported length profile.';
    if (a.facts.Generated || b.facts.Generated || a.facts.Identity || b.facts.Identity) {
        return 'Generated and identity columns need separate review.';
    }
    // Bounds and units belong to the selected SQL profile, independent of
    // the JavaScript string offsets used to highlight the declarations.
    const postgres = dialect === 'postgres';
    const maximum = postgres ? 10485760 : 8000;
    const unit = postgres ? 'characters' : 'bytes';
    const old = a.facts.Length, next = b.facts.Length;
    const valid = (fact) => /^[1-9]\d*$/.test(fact.value) && Number(fact.value) <= maximum;
    if (!old || !next || !valid(old) || !valid(next))
        return 'Both VARCHAR lengths must be explicit numbers from 1 to ' + maximum + '.';
    const before = Number(old.value), after = Number(next.value);
    if (after >= before)
        return 'Only a decrease in the declared ' + (postgres ? 'character' : 'byte') + ' limit can start this check.';
    const range = before === after + 1 ? String(before) : (after + 1) + '–' + before;
    return { attribute: 'Length', type: 'VARCHAR', unit, before: Object.assign(Object.assign({}, old.span), { value: before }), after: Object.assign(Object.assign({}, next.span), { value: after }),
        warning: 'Values requiring ' + range + ' ' + unit + ' could exceed the new limit. Check stored values and incoming writes. No rows were inspected.' };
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
function decimalCapacity(column) {
    const { Type, Precision, Scale } = column.facts;
    if (!Type || !COMPARISON_DECIMAL.test(Type.value) || !Precision || !Scale || !column.typeSpan)
        return;
    const precision = Number(Precision.value), scale = Number(Scale.value);
    if (precision < 1 || precision > 38 || scale < 0 || scale > precision)
        return;
    return { value: Type.value + '(' + precision + ',' + scale + ')', span: column.typeSpan, precision, scale, wholeDigits: precision - scale };
}
// The signed BIGINT endpoints exceed JavaScript's safe integer range.
// Keep exact decimal strings from the declaration review through JSON.
function integerCapacity(column) {
    const type = column.facts.Type;
    if (!type)
        return;
    switch (type.value) {
        case 'SMALLINT': return Object.assign(Object.assign({}, type), { bits: 16, minimum: '-32768', maximum: '32767' });
        case 'INT':
        case 'INTEGER': return Object.assign(Object.assign({}, type), { bits: 32, minimum: '-2147483648', maximum: '2147483647' });
        case 'BIGINT': return Object.assign(Object.assign({}, type), { bits: 64, minimum: '-9223372036854775808', maximum: '9223372036854775807' });
    }
}
function numericChange(group, column, dialect) {
    var _a;
    const a = column.before, b = column.after;
    if (!a || !b || !a.facts.Type || !b.facts.Type)
        return 'Both declared types must be verified.';
    const left = integerCapacity(a), right = integerCapacity(b);
    if (!(left && right) && !(COMPARISON_DECIMAL.test(a.facts.Type.value) && COMPARISON_DECIMAL.test(b.facts.Type.value))) {
        return 'This conversion needs independent review. Choose two supported integers or two explicit decimal declarations.';
    }
    if (dialect !== 'tsql')
        return 'Numeric impact is available for T-SQL only.';
    const attributes = ((_a = column.changes) === null || _a === void 0 ? void 0 : _a.map(c => c.attribute)) || [];
    if (a.issue || b.issue || group.renamed || a.name !== b.name || a.facts.Identity || b.facts.Identity ||
        a.facts.Generated || b.facts.Generated || attributes.some(key => !['Type', 'Precision', 'Scale'].includes(key))) {
        return 'Choose a verified numeric change with no rename, generated values or other edits to this column.';
    }
    if (left && right) {
        if (left.bits === right.bits)
            return 'The declared integer range is unchanged.';
        const rangeReduced = right.bits < left.bits;
        return { attribute: 'Numeric', attributes, family: 'integer', before: left, after: right, rangeReduced, scaleReduced: false,
            warning: rangeReduced ? 'The integer range shrinks. Check stored values and incoming writes for overflow. No rows were inspected.' :
                'The integer range expands. Review consumers that still expect the smaller range. No rows were inspected.' };
    }
    const before = decimalCapacity(a), after = decimalCapacity(b);
    if (!before || !after)
        return 'Specify precision (1–38) and scale (0 through precision) explicitly on both sides.';
    if (before.precision === after.precision && before.scale === after.scale)
        return 'The declared numeric capacity is unchanged.';
    const rangeReduced = after.wholeDigits < before.wholeDigits, scaleReduced = after.scale < before.scale;
    const warnings = [];
    if (rangeReduced)
        warnings.push('Fewer whole digits fit. Check large values for overflow.');
    if (scaleReduced) {
        warnings.push('Fewer fractional digits fit. Conversion may round values.');
        if (after.wholeDigits === before.wholeDigits)
            warnings.push('Rounding near the limit can also overflow.');
    }
    if (!warnings.length)
        warnings.push('Capacity increases. Check whether downstream consumers can accept larger or more precise values.');
    return { attribute: 'Numeric', attributes, family: 'decimal', before, after, rangeReduced, scaleReduced,
        warning: warnings.join(' ') + ' No rows were inspected.' };
}
function assessmentScope(selected, result) {
    return { changeId: selected.changeId, revision: selected.revision, excluded: selected.excludedIds,
        consumerCoverage: !result.coverage.length ? 'unsupplied' : result.gaps.length ? 'partial' : 'checked' };
}
function numericAssessment(selected, result) {
    if (!selected.numeric)
        return undefined;
    return Object.assign(Object.assign(Object.assign({}, assessmentScope(selected, result)), selected.numeric), { scope: 'Selected numeric change only · Before with unchanged consumers' });
}
function numericDetails(change) {
    if (change.family === 'integer')
        return [
            'Before range · ' + change.before.minimum + ' to ' + change.before.maximum,
            'After range · ' + change.after.minimum + ' to ' + change.after.maximum
        ];
    return ['Whole digits · ' + change.before.wholeDigits + ' → ' + change.after.wholeDigits,
        'Fractional digits · ' + change.before.scale + ' → ' + change.after.scale];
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
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    const group = item.group, old = group.before, column = item.column, rename = item.verdict === 'Renamed';
    if (review.blocked || !items.includes(item) || schema.text !== review.before.text)
        return 'Refresh and compare the current Before declaration.';
    const modified = column && item.verdict === 'Modified';
    if (!old || group.issue || (!item.key && !modified && !rename && item.verdict !== 'Removed' && item.verdict !== 'Table removed')) {
        return 'Choose a verified removal, confirmed rename or supported column change for this profile.';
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
    const numericEdit = modified && ((_b = column.changes) === null || _b === void 0 ? void 0 : _b.some(c => ['Type', 'Precision', 'Scale'].includes(c.attribute)));
    const numeric = numericEdit ? numericChange(group, column, dialect) : undefined;
    if (typeof numeric === 'string')
        return numeric;
    const reduction = modified && !nullEdit && !numericEdit ? lengthReduction(group, column, dialect) : undefined;
    if (typeof reduction === 'string')
        return reduction;
    const key = item.key ? keyInvestigation(review, item) : undefined;
    if (typeof key === 'string')
        return key;
    const operation = key ? 'key' : numeric ? 'numeric' : nullability ? 'nullability' : reduction ? 'narrow' : rename ? 'rename' : 'drop';
    var proposal = { revision, changeId: item.id, operation, dialect, table,
        column: (_c = field === null || field === void 0 ? void 0 : field.name) !== null && _c !== void 0 ? _c : null, declaration: (original === null || original === void 0 ? void 0 : original.span) || ((_d = key === null || key === void 0 ? void 0 : key.previous) === null || _d === void 0 ? void 0 : _d.span) || old.span, excluded: [], excludedIds: [], reduction, nullability, numeric, key };
    if (rename) {
        var span = ((_e = column === null || column === void 0 ? void 0 : column.after) === null || _e === void 0 ? void 0 : _e.span) || ((_f = group.after) === null || _f === void 0 ? void 0 : _f.nameSpan);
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
        var name = ((_h = (_g = other.column) === null || _g === void 0 ? void 0 : _g.before) === null || _h === void 0 ? void 0 : _h.name) || ((_k = (_j = other.column) === null || _j === void 0 ? void 0 : _j.after) === null || _k === void 0 ? void 0 : _k.name) || ((_l = other.key) === null || _l === void 0 ? void 0 : _l.detail);
        proposal.excluded.push(other.id + ' · ' + other.group.name + (name ? ' · ' + name : '') + ' · ' + other.verdict);
    }
    if (!modified && ((_m = column === null || column === void 0 ? void 0 : column.changes) === null || _m === void 0 ? void 0 : _m.length))
        proposal.excluded.unshift('Other changes on this column · ' + column.changes.map(c => c.attribute).join(', '));
    if ((original === null || original === void 0 ? void 0 : original.issue) || ((_o = column === null || column === void 0 ? void 0 : column.after) === null || _o === void 0 ? void 0 : _o.issue))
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
    const checked = (current === null || current === void 0 ? void 0 : current.narrowing) || (current === null || current === void 0 ? void 0 : current.nullability) || (current === null || current === void 0 ? void 0 : current.numeric);
    const checkedAttributes = !checked ? [] : checked.attribute === 'Numeric' ? checked.attributes : [checked.attribute];
    return { format: 'sql-cartographer-comparison', version: checked || (current === null || current === void 0 ? void 0 : current.key) ? 2 : 1, revision, direction: 'Before → After', scope: 'Full comparison · Same database',
        dialect: review.before.dialect, completion: partialComparison(review) ? 'partial' : 'complete',
        coverage: { before: comparisonCoverage(review.before), after: comparisonCoverage(review.after) }, counts: review.counts,
        decisions: { confirmed: decisions.confirmed.map(decision), rejected: decisions.rejected.map(decision) }, changes,
        impact: current ? Object.assign(Object.assign({}, current), { scope: 'Selected change only · Before with unchanged consumers', excluded: changes.filter(c => c.id !== current.changeId).map(c => c.id), excludedFacets: ((_b = (_a = changes.find(c => c.id === current.changeId)) === null || _a === void 0 ? void 0 : _a.facets) === null || _b === void 0 ? void 0 : _b.map(c => c.attribute).filter(attribute => !checkedAttributes.includes(attribute))) || [] }) : null,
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
    if (report.impact) {
        lines.push('', '## Selected change only', '', report.impact.changeId + ' · ' + report.impact.operation);
        const key = report.impact.key;
        if (key)
            lines.push('', ...key.lines, key.warning);
        const numeric = report.impact.numeric;
        if (numeric)
            lines.push('', numeric.before.value + ' → ' + numeric.after.value, '', ...numericDetails(numeric).map(s => '- ' + s), '', numeric.warning);
        lines.push('', '```json', JSON.stringify(report.impact, null, 2), '```');
    }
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