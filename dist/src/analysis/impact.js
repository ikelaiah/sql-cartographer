"use strict";
const IMPACT_BATCH_SIZE = 32;
/* Every successful binding in this subset has exactly one possible
   producer. Re-evaluate against that table's remaining column identities
   without editing the declaration, query or diagram. */
function* analyseImpact(schema, entityId, columnName, sources, drop) {
    var _a;
    var result = { findings: [], gaps: [], coverage: [] };
    var tables = new Map();
    for (const entity of schema.entities) {
        if (!entity.unresolved && entity.kind === 'table')
            tables.set(entity.name, entity);
    }
    var target = schema.entities.find(function (e) { return e.id === entityId; });
    var column = target === null || target === void 0 ? void 0 : target.columns.find(function (c) { return c.name === columnName; });
    if (!target || tables.get(target.name) !== target || !column || !target.schema || target.name.split('.').length !== 2) {
        result.blocked = 'Select a declared column of a schema-qualified table, such as dbo.Student.';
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
    var proposed = target.columns.filter(function (c) { return !drop || c !== column; });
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
                var span = { start: statement[0].pos, end: statement[statement.length - 1].end };
                if (statement.some(function (t) { return /^(USE|CREATE|ALTER|BEGIN|DECLARE|SET|IF|WHILE)$/.test(t.u); })) {
                    result.gaps.push({ sourceId: source.id, span: { start: span.start, end: source.text.length },
                        reason: 'The remaining SQL may change scope or contain a module. Attach standalone SELECT statements separately.' });
                    break;
                }
                var projection = bindImpactProjection(statement, tables);
                if (typeof projection === 'string') {
                    result.gaps.push({ sourceId: source.id, span: span, reason: projection });
                    continue;
                }
                bound++;
                if (projection.table !== target)
                    continue;
                var refs = projection.columns.filter(function (p) { return p.column === column; });
                if (refs.length)
                    result.findings.push({ sourceId: source.id, statement: span,
                        references: refs.map(function (p) { return p.span; }), effect: proposed.includes(column) ? 'use' : 'lost' });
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