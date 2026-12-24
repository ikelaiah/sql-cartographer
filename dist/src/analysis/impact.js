"use strict";
const IMPACT_BATCH_SIZE = 32;
const IMPACT_DDL_ID = -1;
/* Inspect declarations, not diagram arrows. Keep each tuple in declaration
   order and count a self-referencing constraint only once. */
function impactConstraints(schema, target, column, drop, result) {
    var _a;
    var entities = new Map(schema.entities.map(function (e) { return [e.id, e]; }));
    function complete(table, columns) {
        return new Set(columns).size === columns.length && columns.every(function (name) {
            return table.columns.some(function (c) { return c.name === name; });
        });
    }
    for (const owner of schema.entities) {
        for (const key of owner.keys.concat(owner.additionalForeignKeys || [])) {
            var ref = key.referenced;
            if (key.kind !== 'fk' || !ref)
                continue;
            // Grouped declarations have no graph edge of their own. Resolve the
            // original qualified name directly and never promote a suffix match.
            const parent = entities.get(ref.norm);
            var span = key.span;
            var name = key.name || owner.name + ' foreign key';
            var remote = ref.columns.length ? ref.columns : ((_a = parent === null || parent === void 0 ? void 0 : parent.keys.find(function (k) { return k.kind === 'pk'; })) === null || _a === void 0 ? void 0 : _a.columns) || [];
            if (owner !== target && parent !== target && parent && !parent.unresolved)
                continue;
            if (!parent || parent.unresolved || parent.kind !== 'table' || !parent.schema || parent.name !== ref.name ||
                !key.columns.length || remote.length !== key.columns.length || !complete(owner, key.columns) || !complete(parent, remote)) {
                result.gaps.push({ sourceId: IMPACT_DDL_ID, span: span,
                    reason: name + ' has an unresolved endpoint or incomplete column pairing.' });
                continue;
            }
            var local = owner === target && (column === null || key.columns.includes(column));
            var referenced = parent === target && (column === null || remote.includes(column));
            if (!local && !referenced)
                continue;
            var actions = [key.onDelete, key.onUpdate];
            if (key.deferrable !== undefined || actions.some(function (a) {
                return a !== undefined && !/^(CASCADE|NO ACTION|SET NULL|SET DEFAULT)$/.test(a);
            }) || tokenize(schema.text.slice(span.start, span.end)).some(function (t) { return t.u === 'MATCH'; })) {
                result.gaps.push({ sourceId: IMPACT_DDL_ID, span: span, reason: name + ' uses unsupported foreign key options.' });
                continue;
            }
            var references = [];
            if (local)
                references.push(Object.assign(Object.assign({}, span), { role: 'Local FK' }));
            if (referenced)
                references.push(Object.assign(Object.assign({}, span), { role: 'Referenced FK' }));
            var pairs = key.columns.map(function (c, j) { return owner.name + '.' + c + ' → ' + parent.name + '.' + remote[j]; });
            result.findings.push({ sourceId: IMPACT_DDL_ID, statement: span, references: references,
                effect: drop ? 'constraint' : 'use', constraint: name + ' · ' + pairs.join(', ') });
        }
    }
}
/* A null column denotes a whole-table investigation. A table read alone
   cannot establish a column use. Shape risks survive as separate evidence. */
function* analyseImpact(schema, entityId, columnName, sources, drop, cat) {
    var _a;
    var result = { findings: [], gaps: [], coverage: [] };
    var tables = new Map();
    for (const entity of schema.entities) {
        if (!entity.unresolved && entity.kind === 'table')
            tables.set(entity.name, entity);
    }
    var target = schema.entities.find(function (e) { return e.id === entityId; });
    if (!target || tables.get(target.name) !== target || !target.schema || target.name.split('.').length !== 2 ||
        columnName !== null && !target.columns.some(function (c) { return c.name === columnName; })) {
        result.blocked = 'Choose a declared, schema-qualified table or column, such as dbo.Student.Fee.';
        return result;
    }
    var issue = schema.diagnostics.find(function (d) {
        return d.severity === 'error' || d.code === 'schema_duplicate_entity' || d.code === 'schema_duplicate_column' ||
            d.code === 'schema_unparsed_statement';
    });
    if (issue) {
        result.blocked = 'Resolve the DDL issue before reviewing uses. ' + issue.message;
        return result;
    }
    // The diagram parser collects declarations and can skip later removals
    // or database switches. These cannot establish a single baseline.
    if (tokenize(schema.text).some(function (t) {
        return /^(USE|DROP|RENAME|EXEC|EXECUTE|SP_RENAME)$/.test(t.u);
    })) {
        result.blocked = 'Supply a DDL snapshot for one database without drops, renames or execution statements.';
        return result;
    }
    impactConstraints(schema, target, columnName, drop, result);
    var count = 0;
    for (const source of sources) {
        var before = result.gaps.length;
        var bound = 0;
        var tokens = tokenize(source.text);
        var diagnostic = (_a = tokens.diagnostics) === null || _a === void 0 ? void 0 : _a[0];
        if (diagnostic || !tokens.length) {
            result.gaps.push({ sourceId: source.id, span: (diagnostic === null || diagnostic === void 0 ? void 0 : diagnostic.span) || { start: 0, end: source.text.length },
                reason: (diagnostic === null || diagnostic === void 0 ? void 0 : diagnostic.message) || 'No statement found.' });
        }
        else {
            for (const statement of impactStatements(tokens)) {
                if (++count % IMPACT_BATCH_SIZE === 0)
                    yield count;
                var span = impactSpan(statement);
                if (statement.some(function (t) { return /^(USE|CREATE|ALTER|BEGIN|DECLARE|IF|WHILE)$/.test(t.u); })) {
                    result.gaps.push({ sourceId: source.id, span: { start: span.start, end: source.text.length },
                        reason: 'The remaining SQL may change scope or contain an unsupported module.' });
                    break;
                }
                var analysis = bindImpactStatement(statement, tables, cat);
                if (typeof analysis === 'string') {
                    result.gaps.push({ sourceId: source.id, span: span, reason: analysis });
                    continue;
                }
                for (const gap of analysis.gaps)
                    result.gaps.push(Object.assign({ sourceId: source.id }, gap));
                if (!analysis.gaps.length)
                    bound++;
                var refs = [];
                var named = false;
                for (const use of analysis.uses) {
                    if (use.table !== target)
                        continue;
                    var shape = use.role === 'Wildcard' || use.role === 'Positional insert';
                    if (columnName !== null && use.column !== columnName && !shape)
                        continue;
                    if (!shape)
                        named = true;
                    // Uses are in source order. A star can cover both sides of a self-join.
                    var previous = refs[refs.length - 1];
                    if (previous && previous.start === use.start && previous.end === use.end)
                        continue;
                    refs.push({ start: use.start, end: use.end, role: use.role, column: use.column, evidence: use.evidence });
                }
                if (refs.length)
                    result.findings.push({ sourceId: source.id, statement: span,
                        references: refs, effect: !named ? 'shape' : drop ? 'lost' : 'use' });
            }
            if (!bound && result.gaps.length === before) {
                result.gaps.push({ sourceId: source.id, span: { start: 0, end: source.text.length }, reason: 'No statement found.' });
            }
        }
        result.coverage.push({ sourceId: source.id, status: result.gaps.length === before ? 'Checked' : bound ? 'Partial' : 'Unresolved' });
        if (sources.length > 1)
            yield count;
    }
    return result;
}
//# sourceMappingURL=impact.js.map