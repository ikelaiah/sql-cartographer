"use strict";
function reviewableInteger(column) {
    return !!column.explicitNotNull && !column.nullable && /^(INT|INTEGER)$/i.test(column.type) &&
        !column.computed && !column.generated;
}
function reviewJoin(schema, plan, expectation, options) {
    var result = { expectation: expectation, findings: [], evidence: [] };
    function stop(state, message, span) {
        result.state = state;
        result.message = message;
        if (span)
            result.evidence.push({ label: 'Show declaration', span: span });
        return result;
    }
    const parent = schema.entities.find(function (e) { return e.id === plan.fromId; });
    if (!parent || parent.unresolved || plan.problems.length || plan.ambiguities.length) {
        return stop('unresolved', 'Choose an unambiguous path between two declared tables.');
    }
    if (plan.joins.length > 2 || plan.bridges.length) {
        return stop('unsupported', 'Check one or two direct joins without bridge tables.');
    }
    if (plan.joins.length === 2) {
        // Independent child branches share a base key. Each pair of matches
        // contributes a row, including an unmatched LEFT branch's NULL row.
        var [a, b] = plan.joins;
        if (a.entityId === b.entityId || !a.reverse || !b.reverse ||
            a.attachToId !== parent.id || b.attachToId !== parent.id) {
            return stop('unsupported', 'Both child tables must join directly to the same parent.');
        }
        var first = reviewJoin(schema, Object.assign(Object.assign({}, plan), { joins: [a] }), expectation, options);
        var second = reviewJoin(schema, Object.assign(Object.assign({}, plan), { joins: [b] }), expectation, options);
        if (first.message)
            return first;
        if (second.message)
            return second;
        var children = schema.entities.filter(function (e) { return e.id === a.entityId || e.id === b.entityId; });
        if (children.some(function (e) {
            return e.keys.some(function (k) {
                var _a;
                return k.kind === 'fk' && ((_a = k.referenced) === null || _a === void 0 ? void 0 : _a.entityId) !== parent.id;
            });
        })) {
            return stop('unsupported', 'Additional child relationships may constrain these matches.');
        }
        first.siblingType = b.joinType;
        if (!expectation)
            return first;
        first.evidence[0].label = 'Show first join';
        second.evidence[0].label = 'Show second join';
        first.evidence.push(...second.evidence.filter(function (e) { return e.label !== 'Show primary key'; }));
        if (b.joinType === 'inner')
            first.findings[0] = second.findings[0];
        first.findings[0].reason = a.joinType === 'left' && b.joinType === 'left'
            ? 'Each LEFT JOIN preserves unmatched base rows.'
            : 'A base row disappears if any INNER JOIN has no match.';
        const left = first.findings[1], right = second.findings[1];
        if (right.state === 'unsupported')
            first.findings[1] = right;
        else if (left.state !== 'unsupported') {
            if (left.warning && right.warning) {
                left.title = 'Independent child fan-out';
                left.reason = 'Two matches in the first child and three in the second would produce six rows for one base key.';
            }
            else if (right.warning)
                first.findings[1] = right;
            else if (!left.warning)
                left.reason = 'Both child join columns have single-column keys.';
        }
        return first;
    }
    var join = plan.joins[0];
    var keys = parent.keys.filter(function (k) { return k.kind === 'pk'; });
    if (keys.length !== 1)
        return stop('unresolved', 'The base table needs one declared primary key.', parent.span);
    var pk = keys[0];
    if (pk.columns.length !== 1)
        return stop('unsupported', 'Composite primary keys are outside this check.', pk.span);
    var key = parent.name + '.' + pk.columns[0];
    if (!plan.selections.some(function (p) { return p.entityId === parent.id && p.column === pk.columns[0]; })) {
        return stop('unresolved', 'Pick ' + key + ' to identify each result row.', pk.span);
    }
    result.key = key;
    if (!join)
        return stop('unresolved', 'Pick a column from a child table to check its join.');
    if (join.kind !== 'declared' || join.predicate || join.selfJoin || !join.reverse ||
        join.attachToId !== parent.id || (join.joinType !== 'left' && join.joinType !== 'inner')) {
        return stop('unsupported', 'Pick the parent first and use a declared LEFT or INNER join to its child.');
    }
    if (options.grouped || options.distinct || options.rowLimit) {
        return stop('unsupported', 'Aggregates, DISTINCT and row limits can change the final rows. Turn them off to check this join.');
    }
    const child = schema.entities.find(function (e) { return e.id === join.entityId; });
    var rel = schema.relationships.find(function (r) { return r.id === join.edgeId; });
    if (!child || child.unresolved || !rel || rel.fromId !== parent.id || rel.toId !== child.id ||
        rel.resolution !== 'exact' || join.resolution !== 'exact') {
        return stop('unresolved', 'The foreign key needs an exact table match. Check schema qualification.', rel === null || rel === void 0 ? void 0 : rel.span);
    }
    if (parent.kind !== 'table' || child.kind !== 'table' || child === parent ||
        join.leftColumns.length !== 1 || join.rightColumns.length !== 1 ||
        rel.fromColumns.length !== 1 || rel.toColumns.length !== 1) {
        return stop('unsupported', 'Use two distinct tables and one single-column foreign key.', rel.span);
    }
    var fk = join.rightColumns[0];
    var left = parent.columns.find(function (c) { return c.name === pk.columns[0]; });
    var right = child.columns.find(function (c) { return c.name === fk; });
    if (!left || !right || join.leftColumns[0] !== left.name || rel.fromColumns[0] !== left.name ||
        rel.toColumns[0] !== fk) {
        return stop('unresolved', 'The complete join pair must match the base primary key and child column exactly.', rel.span);
    }
    var issue = schema.diagnostics.find(function (d) {
        return d.code === 'schema_duplicate_entity' || d.code === 'schema_duplicate_column' ||
            d.severity === 'error' || d.code === 'schema_unparsed_statement';
    });
    if (issue)
        return stop('unresolved', issue.message, issue.span);
    if (!reviewableInteger(left) || !reviewableInteger(right)) {
        return stop('unsupported', 'Both join columns must explicitly declare INT or INTEGER and NOT NULL.', !reviewableInteger(left) ? left.span : right.span);
    }
    result.joinType = join.joinType;
    if (!expectation)
        return result;
    var unique = child.keys.find(function (k) {
        return (k.kind === 'pk' || k.kind === 'unique') && k.columns.length === 1 && k.columns[0] === fk;
    });
    if (!unique && rel.unique) {
        return stop('unresolved', 'The child key spelling differs from the declared join column.', rel.span);
    }
    var limit = child.reviewLimit || parent.reviewLimit;
    result.evidence.push({ label: 'Show relationship', span: rel.span }, { label: 'Show primary key', span: pk.span });
    if (limit)
        result.evidence.push({ label: 'Show limitation', span: limit });
    else if (unique)
        result.evidence.push({ label: 'Show child key', span: unique.span });
    result.findings = directJoinFindings({ parent: parent.name, child: child.name, key, fk,
        joinType: join.joinType, unique: !!unique, limited: !!limit }, expectation);
    return result;
}
// ON decides which child rows count as matches. WHERE sees the padded
// row only when there was no match, even if it rejects every real row.
function filterInclusion(filter, left) {
    const { placement, column, real, acceptsNull } = filter;
    if (!left) {
        if (real === 'none')
            return placement + ' cannot be true for a real child row. INNER JOIN has no padded rows, so the result is empty.';
        return 'INNER JOIN drops parents without a match. ' + (real === 'all'
            ? 'The ' + placement + ' condition passes every real child row.'
            : 'A parent also disappears if none of its matches pass the ' + placement + ' condition.');
    }
    if (placement === 'ON') {
        if (real === 'none')
            return 'No child row can pass ON. LEFT JOIN returns one row with NULL child values for every parent.';
        return 'ON tests child rows before LEFT JOIN fills in NULLs. ' + (real === 'all'
            ? 'All real matches pass. Unmatched parents still appear.'
            : 'Parents with no matches or only rejected matches still appear with NULL child values.');
    }
    if (acceptsNull) {
        if (real === 'none')
            return 'WHERE keeps only unmatched parents. ' + column + ' cannot be NULL on a real child row, so every matched parent disappears.';
        return 'WHERE keeps unmatched parents and real matches where ' + column + ' is NULL. Parents with only non-NULL matches disappear.';
    }
    if (real === 'none')
        return 'WHERE rejects both the NULL-filled rows and every real match. The result is empty.';
    return 'WHERE rejects the NULL-filled row for each unmatched parent. ' + (real === 'all'
        ? 'All real matches survive.'
        : 'Parents whose matches all fail the condition disappear too. LEFT JOIN does not add a replacement row.');
}
// Grouping changes output multiplicity without changing the rows counted.
// A missing parent has no group, so neither aggregate has a value for it.
function groupedJoinFindings(bounds, counts, empty) {
    const { filter, joinType, unique, limited, key } = bounds;
    const padded = joinType === 'left' && ((filter === null || filter === void 0 ? void 0 : filter.placement) !== 'WHERE' || filter.acceptsNull);
    const onlyPadding = (filter === null || filter === void 0 ? void 0 : filter.real) === 'none' && !empty;
    let inputs = 'Several matching rows can enter the same group.';
    if (empty)
        inputs = 'No rows reach GROUP BY. Neither a group nor a count is returned.';
    else if (onlyPadding)
        inputs = 'Each surviving group contains one NULL-filled row.';
    else if ((filter === null || filter === void 0 ? void 0 : filter.fixesKey) || unique && !limited)
        inputs = 'Each surviving group contains exactly one row.';
    else if (limited)
        inputs = 'The number of matching rows in a group is unknown.';
    const findings = [{
            rule: 'repetition', state: 'proven', warning: false, title: 'One row per group',
            reason: 'GROUP BY returns one row for each surviving ' + key + '. ' + inputs
        }];
    for (const count of counts) {
        let reason;
        if (empty)
            reason = 'No group exists, so there is no count to display.';
        else if (onlyPadding)
            reason = count.kind === 'rows'
                ? 'The NULL-filled row counts as 1.' : 'The child value is NULL, so the count is 0.';
        else if (count.kind === 'rows')
            reason = 'Counts every row in the group.' +
                (padded ? ' A NULL-filled row counts as 1.' : ' Every surviving group has at least one row.');
        else if (count.kind === 'null')
            reason = 'The condition leaves only NULL values for this column. Each surviving group returns 0.';
        else {
            reason = count.kind === 'nullable'
                ? 'Counts only non-NULL values. Even real matches can give 0 if all their values are NULL.'
                : 'Counts every surviving child match.';
            if (padded)
                reason += ' A NULL-filled row contributes 0.';
        }
        findings.push({ rule: 'count', state: 'proven', warning: false, title: count.title, reason });
    }
    return findings;
}
function directJoinFindings(bounds, expectation) {
    if (!expectation)
        return [];
    var { parent, child, key, fk, joinType, unique, limited, filter } = bounds;
    var childKey = child + '.' + fk;
    var preserved = joinType === 'left' && (filter === null || filter === void 0 ? void 0 : filter.placement) !== 'WHERE', required = expectation === 'exactly';
    const empty = (filter === null || filter === void 0 ? void 0 : filter.real) === 'none' && !preserved && !(joinType === 'left' && filter.acceptsNull);
    var findings = [];
    findings.push({
        rule: 'inclusion', state: preserved || empty ? 'proven' : 'possible', warning: required && !preserved,
        title: empty ? 'No result rows' : preserved ? 'All base rows included' : required ? 'Missing rows' : 'Missing rows (allowed)',
        reason: filter ? filterInclusion(filter, joinType === 'left') :
            preserved ? 'LEFT JOIN keeps unmatched ' + parent + ' rows with NULL child values.' :
                'INNER JOIN drops unmatched rows from ' + parent + '. The foreign key does not require a matching row in ' + child + '.'
    });
    if (bounds.counts) {
        if (!preserved && !empty)
            findings[0].reason += ' A missing parent has no group and no count.';
        return findings.concat(groupedJoinFindings(bounds, bounds.counts, empty));
    }
    if ((filter === null || filter === void 0 ? void 0 : filter.real) === 'none') {
        findings.push({ rule: 'repetition', state: 'proven', warning: false, title: 'No repetition',
            reason: empty ? 'No rows survive to repeat a key.' : 'Only one NULL-filled row can appear per parent key.' });
    }
    else if (filter === null || filter === void 0 ? void 0 : filter.fixesKey) {
        findings.push({ rule: 'repetition', state: 'proven', warning: false, title: 'At most one match',
            reason: (filter.acceptsNull ? 'T-SQL uniqueness also limits duplicate NULL key combinations. ' :
                'The condition fixes ' + filter.column + ' to one value. ') +
                'Together the condition and join equality cover a declared child key.' });
    }
    else if (limited) {
        findings.push({ rule: 'repetition', state: 'unsupported', warning: false,
            title: 'Repetition unknown', reason: 'A constraint, index or alteration is outside this check. No unconditional match bound is assumed.' });
    }
    else if (unique) {
        findings.push({ rule: 'repetition', state: 'proven', warning: false,
            title: 'At most one match', reason: childKey + ' is a declared single-column key. Two child rows cannot match the same ' + key + '.' });
    }
    else {
        findings.push({ rule: 'repetition', state: 'possible', warning: true,
            title: 'Repeated rows', reason: filter ? 'Multiple child rows can still pass the ' + filter.placement + ' condition for the same ' + key + '.' :
                'No single-column key limits ' + childKey + '. Two matches would return two rows for the same ' + key + '.' });
    }
    return findings;
}
//# sourceMappingURL=join-review.js.map