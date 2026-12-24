"use strict";
function readJoinSelect(sql) {
    var _a;
    const tokens = tokenize(sql);
    const diagnostic = (_a = tokens.diagnostics) === null || _a === void 0 ? void 0 : _a[0];
    if (diagnostic)
        return { message: diagnostic.message, span: diagnostic.span || undefined };
    let i = 0;
    function stop(message) {
        const t = tokens[i] || tokens[i - 1];
        return { message: message, span: t ? impactSpan([t]) : undefined };
    }
    function take(word) {
        var _a;
        if (((_a = tokens[i]) === null || _a === void 0 ? void 0 : _a.u) !== word)
            return false;
        i++;
        return true;
    }
    function name() {
        const value = comparisonName(tokens[i], 'tsql');
        if (value)
            i++;
        return value;
    }
    function pair() {
        const start = i, qualifier = name();
        if (!qualifier || !take('.'))
            return null;
        const column = name();
        if (!column)
            return null;
        return { qualifier: qualifier, name: column, span: impactSpan(tokens.slice(start, i)) };
    }
    function source() {
        const start = i, table = pair();
        if (!table)
            return null;
        take('AS');
        const alias = name();
        return alias ? { name: table.qualifier + '.' + table.name, alias: alias, span: impactSpan(tokens.slice(start, i)) } : null;
    }
    if (!take('SELECT'))
        return stop('Start with one T-SQL SELECT.');
    const projections = [];
    do {
        const ref = pair();
        if (!ref)
            return stop('Select explicit alias.column references without expressions or wildcards.');
        projections.push(ref);
    } while (take(','));
    if (!take('FROM'))
        return stop('Expected FROM after the selected columns.');
    const parent = source();
    if (!parent)
        return stop('Use a schema-qualified parent and an alias, such as dbo.Student AS s.');
    const joinStart = i, kind = take('LEFT') ? 'left' : 'inner';
    if (kind === 'left')
        take('OUTER');
    else
        take('INNER');
    if (!take('JOIN'))
        return stop('Use one INNER JOIN or LEFT JOIN.');
    const child = source();
    if (!child)
        return stop('Use a schema-qualified child and an alias, such as dbo.Guardian AS g.');
    const onStart = i;
    if (!take('ON'))
        return stop('Expected ON and one column equality.');
    const a = pair();
    if (!a || !take('='))
        return stop('Use a single equality between alias-qualified columns.');
    const b = pair();
    if (!b)
        return stop('Expected alias.column after the equality.');
    const on = impactSpan(tokens.slice(onStart, i));
    take(';');
    if (i !== tokens.length)
        return stop('Only one unfiltered join is supported. Review stops at ' + tokens[i].v.slice(0, 40) + '.');
    return { parent, child, kind, projections, a, b, on, join: impactSpan(tokens.slice(joinStart, onStart)) };
}
/** Check the complete pasted statement against the current immutable ERD
    snapshot. All evidence addresses the original SQL or DDL, never a plan. */
function reviewPastedJoin(schema, sql, expectation) {
    var _a, _b, _c, _d;
    function stop(state, message, span, source = 'SQL') {
        return { state, message, expectation, findings: [], evidence: span ? [{ source, span, label: 'Inspect ' + source }] : [] };
    }
    const query = readJoinSelect(sql);
    if ('message' in query)
        return stop('unsupported', query.message, query.span);
    const { parent, child, projections, a, b, kind, on, join } = query;
    if (parent.alias.toUpperCase() === child.alias.toUpperCase()) {
        return stop('unresolved', 'Give the two tables distinct aliases.', child.span);
    }
    if (parent.name.toUpperCase() === child.name.toUpperCase()) {
        return stop('unsupported', 'Self joins are outside this check.', child.span);
    }
    // Diagram IDs can fold case or resolve a last-name match. The snapshot
    // reader preserves the declared spelling and validates original key pairs.
    const job = comparisonSnapshot({ text: schema.text, complete: true, dialect: 'tsql' });
    let step = job.next();
    while (!step.done)
        step = job.next();
    const snapshot = step.value;
    if (snapshot.blocked)
        return stop('unresolved', 'Check the DDL. ' + snapshot.blocked);
    function bind(source) {
        const table = snapshot.tables.get(source.name.toUpperCase());
        if (!table || table.name !== source.name || table.kind !== 'table' || table.issue)
            return;
        const entity = schema.entities.find(e => !e.unresolved && e.kind === 'table' && e.span.start === table.span.start);
        if (entity)
            return { table, entity };
    }
    const left = bind(parent), right = bind(child);
    if (!left || !right) {
        const missing = left ? child : parent;
        return stop('unresolved', 'Check the exact schema, spelling and declaration of ' + missing.name + '.', missing.span);
    }
    for (const ref of [...projections, a, b]) {
        const table = ref.qualifier === parent.alias ? left.table : ref.qualifier === child.alias ? right.table : null;
        if (!table || ((_a = table.columns.get(ref.name.toUpperCase())) === null || _a === void 0 ? void 0 : _a.name) !== ref.name) {
            return stop('unresolved', 'Cannot bind ' + ref.qualifier + '.' + ref.name + ' to one declared column.', ref.span);
        }
    }
    const pk = left.table.keys.find(k => k.kind === 'Primary key');
    if (!pk || pk.issue)
        return stop('unresolved', 'Declare one primary key on ' + parent.name + '.', left.table.span, 'DDL');
    if (pk.columns.length !== 1)
        return stop('unsupported', 'Composite keys are outside this check.', pk.span, 'DDL');
    const base = pk.columns[0], key = parent.name + '.' + base;
    const projected = projections.find(p => p.qualifier === parent.alias && p.name === base);
    if (!projected)
        return stop('unresolved', 'Select ' + parent.alias + '.' + base + ' to identify the result key.', pk.span, 'DDL');
    const [p, c] = a.qualifier === parent.alias ? [a, b] : [b, a];
    if (p.qualifier !== parent.alias || p.name !== base || c.qualifier !== child.alias) {
        return stop('unsupported', 'The equality must join the projected parent key to its child.', on);
    }
    const fk = c.name;
    const pair = right.table.keys.find(k => {
        var _a;
        return k.kind === 'Foreign key' && !k.issue && k.target === parent.name &&
            k.columns.length === 1 && k.columns[0] === fk && ((_a = k.remote) === null || _a === void 0 ? void 0 : _a[0]) === base;
    });
    const exact = schema.relationships.some(r => r.resolution === 'exact' && r.fromId === left.entity.id && r.toId === right.entity.id &&
        r.fromColumns.length === 1 && r.fromColumns[0] === base && r.toColumns[0] === fk);
    if (!pair || !exact)
        return stop('unresolved', 'No exact declared foreign key matches this ON equality. Check both columns and the qualified target.', on);
    for (const [side, column] of [[left, base], [right, fk]]) {
        const declared = side.table.columns.get(column.toUpperCase());
        const field = side.entity.columns.find(col => col.name === column);
        if (!field || !reviewableInteger(field) || declared.issue || ((_b = declared.facts.Nullability) === null || _b === void 0 ? void 0 : _b.value) !== 'NOT NULL' ||
            !/^(INT|INTEGER)$/.test(((_c = declared.facts.Type) === null || _c === void 0 ? void 0 : _c.value) || '')) {
            return stop('unsupported', 'Both join columns must explicitly declare INT or INTEGER and NOT NULL.', declared.declaration, 'DDL');
        }
    }
    const unique = right.table.keys.find(k => !k.issue && (k.kind === 'Primary key' || k.kind === 'Unique constraint' || k.unique) &&
        k.columns.length === 1 && k.columns[0] === fk);
    const limit = right.entity.reviewLimit || left.entity.reviewLimit || ((_d = right.table.keys.find(k => k.issue)) === null || _d === void 0 ? void 0 : _d.span);
    const evidence = [
        { source: 'SQL', label: 'Projected key', span: projected.span },
        { source: 'SQL', label: 'Join', span: join },
        { source: 'SQL', label: 'ON equality', span: on },
        { source: 'DDL', label: 'Parent key', span: pk.span },
        { source: 'DDL', label: 'Foreign key', span: pair.span },
        { source: 'DDL', label: limit ? 'Key limitation' : unique ? 'Child key' : 'Child declaration', span: limit || (unique === null || unique === void 0 ? void 0 : unique.span) || right.table.span }
    ];
    const bounds = { parent: parent.name, child: child.name, key, fk, joinType: kind, unique: !!unique, limited: !!limit };
    return { key, joinType: kind, expectation, evidence, bounds, findings: directJoinFindings(bounds, expectation) };
}
//# sourceMappingURL=join-select.js.map