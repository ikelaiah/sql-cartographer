"use strict";
const JOIN_INT_MIN = -2147483648, JOIN_INT_MAX = 2147483647;
function readJoinSelect(sql, dialect = 'tsql') {
    var _a, _b, _c, _d, _e;
    const parsed = impactTokens(sql, dialect);
    if (typeof parsed === 'string')
        return { message: parsed };
    const tokens = parsed;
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
        const value = comparisonName(tokens[i], dialect);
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
        return stop('Start with one SELECT.');
    const projections = [];
    const counts = [];
    let sum;
    do {
        const aggregate = (_b = tokens[i]) === null || _b === void 0 ? void 0 : _b.u;
        if ((aggregate === 'COUNT' || aggregate === 'SUM') && ((_c = tokens[i + 1]) === null || _c === void 0 ? void 0 : _c.v) === '(') {
            if (sum || (aggregate === 'SUM' && counts.length))
                return stop('Review one SUM without other aggregates.');
            const start = i;
            i += 2;
            const star = aggregate === 'COUNT' && take('*'), argument = star ? null : pair();
            if (!star && !argument)
                return stop('Use one alias-qualified column or COUNT(*).');
            if (!take(')'))
                return stop('Only one simple argument is supported.');
            const span = impactSpan(tokens.slice(start, i));
            let alias = '';
            if (take('AS') || (((_d = tokens[i]) === null || _d === void 0 ? void 0 : _d.type) === 'word' && tokens[i].u !== 'FROM')) {
                const label = name();
                if (!label)
                    return stop('Use a plain name for the aggregate label.');
                alias = label;
            }
            if (aggregate === 'SUM' && argument) {
                sum = { argument, alias, span };
                continue;
            }
            if (counts.some(c => !!c.argument === !!argument)) {
                return { message: 'Use at most one COUNT(*) and one COUNT of a child column.', span };
            }
            counts.push({ argument, alias, span });
            continue;
        }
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
    function branch() {
        var _a, _b, _c, _d, _e;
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
        const equalities = [];
        let filter;
        const joinEnd = i;
        if (((_a = tokens[i]) === null || _a === void 0 ? void 0 : _a.u) !== 'ON')
            return stop('Expected ON and a column equality.');
        do {
            const start = i, placement = tokens[i].u === 'WHERE' ? 'WHERE' : 'ON';
            if (filter && (placement === 'WHERE' || equalities.length))
                return stop('Only one child condition is supported, in ON or WHERE.');
            i++;
            const ref = pair();
            if (!ref)
                return stop('Use an alias-qualified column without functions or nested expressions.');
            let test;
            if (take('IS')) {
                const negate = take('NOT');
                if (!take('NULL'))
                    return stop('Use IS NULL or IS NOT NULL.');
                test = { operator: negate ? 'IS NOT NULL' : 'IS NULL' };
            }
            else {
                const operator = (_b = tokens[i]) === null || _b === void 0 ? void 0 : _b.v;
                if (!['=', '<>', '!=', '<', '<=', '>', '>='].includes(operator))
                    return stop('Use an integer comparison or a NULL test.');
                i++;
                if (operator === '=' && ((_c = tokens[i]) === null || _c === void 0 ? void 0 : _c.type) === 'word') {
                    if (placement !== 'ON')
                        return stop('Only ON key equalities can compare two columns.');
                    const b = pair();
                    if (!b)
                        return stop('Expected alias.column after the equality.');
                    equalities.push({ a: ref, b, on: impactSpan(tokens.slice(start, i)) });
                    continue;
                }
                const negative = take('-');
                if (!negative)
                    take('+');
                const literal = tokens[i];
                if ((literal === null || literal === void 0 ? void 0 : literal.type) !== 'num' || !/^\d+$/.test(literal.v))
                    return stop('Compare the child column with a whole number.');
                const value = Number(literal.v) * (negative ? -1 : 1);
                if (value < JOIN_INT_MIN || value > JOIN_INT_MAX)
                    return stop('Use an integer in the signed 32-bit range.');
                i++;
                test = { operator, value };
            }
            if (filter)
                return stop('Use one ON key equality and at most one child condition.');
            filter = { placement, ref, test, span: impactSpan(tokens.slice(start, i)) };
        } while (((_d = tokens[i]) === null || _d === void 0 ? void 0 : _d.u) === 'AND' || ((_e = tokens[i]) === null || _e === void 0 ? void 0 : _e.u) === 'WHERE');
        if (!equalities.length)
            return stop('The ON clause needs an equality between parent and child columns.');
        return { child, kind, equalities, filter, join: impactSpan(tokens.slice(joinStart, joinEnd)) };
    }
    const first = branch();
    if ('message' in first)
        return first;
    let sibling;
    if (['JOIN', 'INNER', 'LEFT'].includes((_e = tokens[i]) === null || _e === void 0 ? void 0 : _e.u)) {
        const second = branch();
        if ('message' in second)
            return second;
        sibling = second;
    }
    let group;
    if (counts.length || sum) {
        const start = i;
        if (!take('GROUP') || !take('BY'))
            return stop('Group the aggregate by the projected parent key.');
        const key = pair();
        if (!key)
            return stop('Group by the alias-qualified parent key.');
        group = { key, span: impactSpan(tokens.slice(start, i)), counts, sum };
    }
    take(';');
    if (i !== tokens.length)
        return stop('Unsupported clause or extra input. Review stops at ' + tokens[i].v.slice(0, 40) + '.');
    return Object.assign(Object.assign({ parent, projections }, first), { sibling, group });
}
// Compare the set of real child rows with the separate NULL-filled row.
// Only a decimal INT literal is accepted, so the endpoints are exact.
function joinFilterRange(test, nonNull) {
    if (!('value' in test)) {
        if (!nonNull)
            return test.operator === 'IS NULL' ? 'single-value' : 'some';
        return test.operator === 'IS NULL' ? 'none' : 'all';
    }
    if (test.operator === '=')
        return 'single-value';
    if (test.operator === '!=' || test.operator === '<>')
        return 'some';
    const below = test.operator.startsWith('<');
    const distance = below ? test.value - JOIN_INT_MIN : JOIN_INT_MAX - test.value;
    const count = distance + (test.operator.endsWith('=') ? 1 : 0);
    if (count === 0)
        return 'none';
    if (count === 1)
        return 'single-value';
    return count === JOIN_INT_MAX - JOIN_INT_MIN + 1 ? 'all' : 'some';
}
function joinColumnList(names) {
    return names.length === 1 ? names[0] : '(' + names.join(', ') + ')';
}
function declaredJoinInteger(side, name) {
    var _a, _b;
    const declared = side.table.columns.get(name.toUpperCase());
    const field = side.entity.columns.find(column => column.name.toUpperCase() === name.toUpperCase());
    return !!field && reviewableInteger(field) && (declared === null || declared === void 0 ? void 0 : declared.name) === name && !declared.issue &&
        ((_a = declared.facts.Nullability) === null || _a === void 0 ? void 0 : _a.value) === 'NOT NULL' && /^(INT|INTEGER)$/.test(((_b = declared.facts.Type) === null || _b === void 0 ? void 0 : _b.value) || '');
}
/** Check the complete pasted statement against the current immutable ERD
    snapshot. All evidence addresses the original SQL or DDL, never a plan. */
function reviewPastedJoin(schema, sql, expectation, dialect = 'tsql') {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    function stop(state, message, span, source = 'SQL') {
        return { state, message, expectation, findings: [], evidence: span ? [{ source, span, label: 'Inspect ' + source }] : [] };
    }
    if (!['tsql', 'postgres', 'db2', 'sqlite'].includes(dialect))
        return stop('unsupported', 'Choose a supported SQL profile.');
    const query = readJoinSelect(sql, dialect);
    if ('message' in query)
        return stop('unsupported', query.message, query.span);
    const { parent, child, projections, kind, sibling } = query;
    const sources = sibling ? [parent, child, sibling.child] : [parent, child];
    if (new Set(sources.map(s => s.alias.toUpperCase())).size !== sources.length) {
        return stop('unresolved', 'Give every table a distinct alias.', sources[sources.length - 1].span);
    }
    if (new Set(sources.map(s => s.name.toUpperCase())).size !== sources.length) {
        return stop('unsupported', 'Self joins and repeated tables are outside this check.', sources[sources.length - 1].span);
    }
    if (((_a = query.group) === null || _a === void 0 ? void 0 : _a.sum) && query.filter)
        return stop('unsupported', 'Use SUM without filters.', query.filter.span);
    if (sibling && (query.filter || sibling.filter || ((_b = query.group) === null || _b === void 0 ? void 0 : _b.counts.length))) {
        return stop('unsupported', 'Use two independent joins without filters or grouped counts.', ((_c = query.filter) === null || _c === void 0 ? void 0 : _c.span) || ((_d = sibling.filter) === null || _d === void 0 ? void 0 : _d.span) || ((_e = query.group) === null || _e === void 0 ? void 0 : _e.span));
    }
    // Diagram IDs can fold case or resolve a last-name match. The snapshot
    // reader preserves the declared spelling and validates original key pairs.
    const sqlite = dialect === 'sqlite';
    const job = comparisonSnapshot({ text: schema.text, complete: true, dialect }, sqlite);
    let step = job.next();
    while (!step.done)
        step = job.next();
    const snapshot = step.value;
    if (snapshot.blocked)
        return stop('unresolved', 'Check the DDL. ' + snapshot.blocked);
    if (sqlite && Array.from(snapshot.tables.values()).some(t => t.schema !== 'main')) {
        return stop('unsupported', 'Use main for every SQLite table and unqualified names in REFERENCES.');
    }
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
    const other = sibling && bind(sibling.child);
    if (sibling && !other)
        return stop('unresolved', 'Check the second child declaration.', sibling.child.span);
    if (other && [right, other].some(side => side.table.keys.some(k => k.kind === 'Foreign key' && k.target !== parent.name))) {
        return stop('unsupported', 'Additional child relationships may constrain these matches.', sibling === null || sibling === void 0 ? void 0 : sibling.join);
    }
    for (const ref of projections) {
        const table = ref.qualifier === parent.alias ? left.table : ref.qualifier === child.alias ? right.table :
            ref.qualifier === (sibling === null || sibling === void 0 ? void 0 : sibling.child.alias) ? other === null || other === void 0 ? void 0 : other.table : null;
        if (!table || ((_f = table.columns.get(ref.name.toUpperCase())) === null || _f === void 0 ? void 0 : _f.name) !== ref.name) {
            return stop('unresolved', 'Cannot bind ' + ref.qualifier + '.' + ref.name + ' to one declared column.', ref.span);
        }
    }
    const pk = left.table.keys.find(k => k.kind === 'Primary key');
    if (!pk || pk.issue)
        return stop('unresolved', 'Declare one primary key on ' + parent.name + '.', left.table.span, 'DDL');
    const composite = pk.columns.length > 1;
    const base = pk.columns[0], key = parent.name + (composite ? ' ' : '.') + joinColumnList(pk.columns);
    const evidence = [];
    for (const name of pk.columns) {
        const ref = projections.find(p => p.qualifier === parent.alias && p.name === name);
        if (!ref)
            return stop('unresolved', 'Select ' + parent.alias + '.' + name + ' to identify the complete result key.', pk.span, 'DDL');
        evidence.push({ source: 'SQL', label: composite ? 'Projected ' + name : 'Projected key', span: ref.span });
    }
    if (composite && (query.group || query.filter || sibling)) {
        return stop('unsupported', 'Composite joins support one unfiltered, ungrouped branch.', pk.span, 'DDL');
    }
    if (query.group) {
        const { key: groupKey, span } = query.group;
        if (groupKey.qualifier !== parent.alias || groupKey.name !== base) {
            return stop('unsupported', 'Group only by the selected parent primary key.', span);
        }
        const extra = projections.find(ref => ref.qualifier !== parent.alias || ref.name !== base) || projections[1];
        if (extra)
            return stop('unsupported', 'Select only the grouped parent key and the supported aggregates.', extra.span);
    }
    const parentKey = pk, parentTable = left;
    function checkBranch(branch, target, prefix) {
        var _a, _b;
        const { child, join, equalities } = branch;
        const written = new Map();
        const used = new Set();
        for (const { a, b, on } of equalities) {
            const [p, c] = a.qualifier === parent.alias ? [a, b] : [b, a];
            if (p.qualifier !== parent.alias || c.qualifier !== child.alias || !parentKey.columns.includes(p.name)) {
                return stop('unsupported', 'Each equality must connect the parent key to this child.', on);
            }
            if (written.has(p.name) || used.has(c.name))
                return stop('unsupported', 'Repeated or conflicting ON pair for ' + p.name + ' and ' + c.name + '.', on);
            written.set(p.name, c.name);
            used.add(c.name);
        }
        // Normalize by parent column, never by independently sorting the two
        // sides. Every pair must belong to the same exact declared relationship.
        const candidates = target.table.keys.filter(k => {
            var _a;
            return k.kind === 'Foreign key' && !k.issue && k.target === parent.name &&
                ((_a = k.remote) === null || _a === void 0 ? void 0 : _a.length) === parentKey.columns.length && k.remote.every(name => parentKey.columns.includes(name));
        });
        const matches = candidates.filter(k => k.columns.every((name, i) => written.get(k.remote[i]) === name));
        const pair = matches[0];
        if (!pair) {
            const compatible = candidates.filter(k => k.columns.every((name, i) => !written.has(k.remote[i]) || written.get(k.remote[i]) === name));
            const expected = compatible.length === 1 ? compatible[0] : candidates.length === 1 ? candidates[0] : undefined;
            if (composite && expected) {
                const index = expected.columns.findIndex((name, i) => written.get(expected.remote[i]) !== name);
                const column = expected.remote[index], term = equalities.find(({ a, b }) => (a.qualifier === parent.alias ? a : b).name === column);
                const reason = term ? 'Mismatched' : 'Missing';
                const result = stop('unresolved', reason + ' pair relative to the declared FK. Expected ' + parent.alias + '.' + column +
                    ' = ' + child.alias + '.' + expected.columns[index] + '.', (term === null || term === void 0 ? void 0 : term.on) || equalities[0].on);
                result.evidence.push({ source: 'DDL', label: 'Foreign key', span: expected.span });
                return result;
            }
            return stop('unresolved', 'No exact declared foreign key matches this ON equality. Check the complete set of column pairs and the qualified target.', equalities[0].on);
        }
        // The snapshot above already bound exact profile spellings and ruled
        // out collisions. The diagram retains the original identifier case.
        const same = (a, b) => a.toUpperCase() === b.toUpperCase();
        const exact = schema.relationships.some(r => (r.resolution === 'exact' || sqlite && r.resolution === 'heuristic') &&
            r.fromId === parentTable.entity.id && r.toId === target.entity.id &&
            r.fromColumns.length === pair.columns.length && r.toColumns.length === pair.columns.length &&
            pair.columns.every((name, i) => same(r.fromColumns[i], pair.remote[i]) && same(r.toColumns[i], name)));
        if (!exact)
            return stop('unresolved', 'Check the exact table and foreign key declaration.', pair.span, 'DDL');
        for (const [side, columns] of [[parentTable, parentKey.columns], [target, pair.columns]]) {
            for (const column of columns) {
                if (!declaredJoinInteger(side, column)) {
                    return stop('unsupported', 'All join columns must explicitly declare INT or INTEGER and NOT NULL.', (_a = side.table.columns.get(column.toUpperCase())) === null || _a === void 0 ? void 0 : _a.declaration, 'DDL');
                }
            }
        }
        const unique = target.table.keys.find(k => !k.issue && (k.kind === 'Primary key' || k.kind === 'Unique constraint' || k.unique) &&
            k.columns.length > 0 && k.columns.every(name => used.has(name)));
        const limit = target.entity.reviewLimit || parentTable.entity.reviewLimit || ((_b = target.table.keys.find(k => k.issue)) === null || _b === void 0 ? void 0 : _b.span);
        evidence.push({ source: 'SQL', label: prefix + 'Join', span: join });
        equalities.forEach(({ on }, i) => {
            evidence.push({ source: 'SQL', label: prefix + 'ON equality' + (composite ? ' ' + (i + 1) : ''), span: on });
        });
        if (branch === query)
            evidence.push({ source: 'DDL', label: 'Parent key', span: parentKey.span });
        evidence.push({ source: 'DDL', label: prefix + 'Foreign key', span: pair.span }, { source: 'DDL', label: prefix + (limit ? 'Key limitation' : unique ? 'Child key' : 'Child declaration'), span: limit || (unique === null || unique === void 0 ? void 0 : unique.span) || target.table.span });
        return { parent: parent.name, child: child.name, key, fk: joinColumnList(pair.columns), joinType: branch.kind,
            unique: !!unique, limited: !!limit, composite };
    }
    const first = checkBranch(query, right, sibling ? 'First ' : '');
    if ('findings' in first)
        return first;
    const bounds = first;
    if (sibling && other) {
        const second = checkBranch(sibling, other, 'Second ');
        if ('findings' in second)
            return second;
        bounds.sibling = second;
    }
    const { fk, unique } = bounds;
    const childTable = right.table;
    function childColumn(ref, purpose) {
        var _a;
        if (ref.qualifier === parent.alias)
            return stop('unsupported', purpose + ' requires a child column.', ref.span);
        const column = childTable.columns.get(ref.name.toUpperCase());
        if (ref.qualifier !== child.alias || (column === null || column === void 0 ? void 0 : column.name) !== ref.name) {
            return stop('unresolved', 'Check the child alias and column spelling for ' + purpose + '.', ref.span);
        }
        const primary = childTable.keys.find(k => !k.issue && k.kind === 'Primary key' && k.columns.includes(ref.name));
        const nullability = (_a = column.facts.Nullability) === null || _a === void 0 ? void 0 : _a.value;
        // A SQLite rowid table can admit NULL in a declared primary key.
        const nonNull = nullability === 'NOT NULL' || !!primary && !sqlite;
        if (column.issue || column.facts.Generated || (!nullability && !nonNull) || (primary && nullability === 'NULL')) {
            return stop('unresolved', purpose + ' needs a known column type and nullability. Check its declaration.', column.declaration, 'DDL');
        }
        evidence.push({ source: 'DDL', label: purpose + ' column', span: column.declaration });
        if (primary && !nullability)
            evidence.push({ source: 'DDL', label: purpose + ' primary key', span: primary.span });
        return { column, nonNull };
    }
    if (query.filter) {
        const { ref, test, placement, span } = query.filter;
        evidence.push({ source: 'SQL', label: placement + ' filter', span });
        const bound = childColumn(ref, 'Filter');
        if ('findings' in bound)
            return bound;
        const { column, nonNull } = bound;
        if ('value' in test && (!nonNull || !/^(INT|INTEGER)$/.test(((_g = column.facts.Type) === null || _g === void 0 ? void 0 : _g.value) || ''))) {
            return stop('unsupported', 'Integer comparisons require a non-null INT or INTEGER child column.', column.declaration, 'DDL');
        }
        // A fixed value can complete a unique (FK, flag) pair or fix an
        // independent child key. Exclude filtered indexes and other opaque keys.
        const real = sqlite && 'value' in test && test.operator !== '=' ? 'some' : joinFilterRange(test, nonNull);
        const fixedKey = real === 'single-value' && (test.operator !== 'IS NULL' || dialect === 'tsql') && !unique && right.table.keys.find(k => !k.issue &&
            (k.kind === 'Primary key' || k.kind === 'Unique constraint' || k.unique) && k.columns.includes(ref.name) &&
            k.columns.every(name => name === fk || name === ref.name));
        if (fixedKey)
            evidence.push({ source: 'DDL', label: 'Qualifying key', span: fixedKey.span });
        const condition = ref.qualifier + '.' + ref.name + ' ' + test.operator + ('value' in test ? ' ' + test.value : '');
        bounds.filter = { placement, column: child.name + '.' + ref.name, condition, real,
            acceptsNull: test.operator === 'IS NULL', fixesKey: !!fixedKey };
    }
    if (query.group) {
        evidence.push({ source: 'SQL', label: 'Group key', span: query.group.span });
        const sum = query.group.sum;
        if (sum) {
            const { argument, alias, span } = sum;
            const owner = argument.qualifier === parent.alias ? left : argument.qualifier === child.alias ? right :
                argument.qualifier === (sibling === null || sibling === void 0 ? void 0 : sibling.child.alias) ? other : undefined;
            const amount = owner === null || owner === void 0 ? void 0 : owner.table.columns.get(argument.name.toUpperCase());
            if (!owner || !amount || amount.name !== argument.name) {
                return stop('unresolved', 'Bind SUM to one declared amount column.', argument.span);
            }
            const sourceKey = owner.table.keys.find(k => k.kind === 'Primary key' && !k.issue);
            if (!sourceKey || sourceKey.columns.length !== 1) {
                return stop('unsupported', 'SUM needs one declared single-column primary key on its source.', owner.table.span, 'DDL');
            }
            const sourceId = sourceKey.columns[0];
            for (const name of [sourceId, argument.name]) {
                if (!declaredJoinInteger(owner, name)) {
                    return stop('unsupported', 'SUM requires an explicit NOT NULL integer measure and source key.', (_h = owner.table.columns.get(name.toUpperCase())) === null || _h === void 0 ? void 0 : _h.declaration, 'DDL');
                }
            }
            const expression = 'SUM(' + argument.qualifier + '.' + argument.name + ')';
            bounds.sum = { source: owner.table.name, key: owner.table.name + '.' + sourceId, title: alias ? alias + ' · ' + expression : expression };
            evidence.push({ source: 'SQL', label: expression, span }, { source: 'DDL', label: 'Amount', span: amount.declaration }, { source: 'DDL', label: 'Contribution key', span: sourceKey.span });
        }
        const counts = [];
        for (const { argument, alias, span } of query.group.counts) {
            const expression = 'COUNT(' + (argument ? argument.qualifier + '.' + argument.name : '*') + ')';
            const title = alias ? alias + ' · ' + expression : expression;
            evidence.push({ source: 'SQL', label: expression, span });
            if (!argument) {
                counts.push({ title, kind: 'rows' });
                continue;
            }
            const bound = childColumn(argument, 'COUNT');
            if ('findings' in bound)
                return bound;
            if (dialect === 'tsql' && ((_j = bound.column.facts.Type) === null || _j === void 0 ? void 0 : _j.value) === 'TEXT') {
                return stop('unsupported', 'T-SQL COUNT does not accept a TEXT argument.', bound.column.declaration, 'DDL');
            }
            // A predicate on this same column narrows the values on real
            // surviving matches. Outer padding is handled independently.
            const tested = ((_k = query.filter) === null || _k === void 0 ? void 0 : _k.ref.name) === argument.name;
            const kind = tested && ((_l = bounds.filter) === null || _l === void 0 ? void 0 : _l.acceptsNull) ? 'null' : bound.nonNull || tested ? 'non-null' : 'nullable';
            counts.push({ title, kind });
        }
        if (counts.length)
            bounds.counts = counts;
    }
    const example = pastedExample(schema, query, bounds, other ? [left, right, other] : [left, right], dialect);
    return { key, joinType: kind, siblingType: sibling === null || sibling === void 0 ? void 0 : sibling.kind, expectation, evidence, bounds, example, findings: pastedJoinFindings(bounds, expectation) };
}
// Carry the verified bindings into the bag model without asking the query
// planner for another path. Decline every shape the evaluator cannot model.
function pastedExample(schema, query, bounds, sides, dialect) {
    var _a, _b, _c;
    if (query.filter || query.group || bounds.composite || bounds.limited || ((_a = bounds.sibling) === null || _a === void 0 ? void 0 : _a.limited) ||
        query.projections.length > EXAMPLE_COLUMNS || schema.diagnostics.some(d => dialect !== 'sqlite' || d.code !== 'schema_unresolved_reference'))
        return;
    if (!exampleDeclarations(schemaStatements(tokenize(schema.text))))
        return;
    const model = { status: 'unsupported', message: '', tried: 0, tables: [], projection: [] };
    const branches = [bounds, bounds.sibling];
    for (const [i, side] of sides.entries()) {
        const branch = branches[i - 1];
        const fk = branch && side.entity.columns.find(c => c.name.toUpperCase() === branch.fk.toUpperCase());
        if (branch && !fk)
            return;
        const table = exampleTable(side.entity, branch && fk ? {
            rightColumns: [fk.name], attachToId: sides[0].entity.id, joinType: branch.joinType
        } : undefined);
        if (!table || branch && table.unique.includes(table.foreign) !== branch.unique)
            return;
        model.tables.push(table);
    }
    const aliases = [query.parent.alias, query.child.alias, (_b = query.sibling) === null || _b === void 0 ? void 0 : _b.child.alias];
    for (const ref of query.projections) {
        const table = aliases.indexOf(ref.qualifier);
        const column = (_c = model.tables[table]) === null || _c === void 0 ? void 0 : _c.entity.columns.findIndex(c => c.name.toUpperCase() === ref.name.toUpperCase());
        if (column === undefined || column < 0)
            return;
        model.projection.push({ table, column, label: ref.qualifier + '.' + ref.name });
    }
    return model;
}
//# sourceMappingURL=join-select.js.map