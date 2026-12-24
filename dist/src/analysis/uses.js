"use strict";
function impactIdentifier(token) {
    if (!token || token.type !== 'word')
        return null;
    if (token.v.startsWith('[') && token.v.endsWith(']'))
        return token.v.slice(1, -1).replace(/\]\]/g, ']');
    if (!/^[A-Za-z_][A-Za-z_0-9$]*$/.test(token.v) ||
        /^(SELECT|FROM|AS|DISTINCT|ALL|TOP|INTO|WHERE|JOIN|LEFT|RIGHT|FULL|INNER|OUTER|CROSS|ON|GROUP|BY|ORDER|HAVING|UNION|EXCEPT|INTERSECT|WITH|GO|NULL|FOR|OPTION|END|BEGIN|EXEC|USE|OFFSET|FETCH|APPLY)$/.test(token.u))
        return null;
    return token.v;
}
function bindImpactProjection(tokens, tables) {
    var _a, _b, _c;
    var unsupported = 'Only standalone SELECT lists of named columns from one schema-qualified table are supported.';
    if (tokens[0].u === 'EXEC' || tokens[0].u === 'EXECUTE')
        return 'EXEC may have a dynamic target. Its dependencies are unknown.';
    if (tokens[0].u !== 'SELECT')
        return unsupported;
    var from = tokens.findIndex(function (t) { return t.u === 'FROM'; });
    if (from < 2)
        return unsupported;
    var schema = impactIdentifier(tokens[from + 1]);
    var name = impactIdentifier(tokens[from + 3]);
    if (!schema || !name || ((_a = tokens[from + 2]) === null || _a === void 0 ? void 0 : _a.v) !== '.' || schema.includes('.') || name.includes('.'))
        return unsupported;
    var table = tables.get(schema + '.' + name);
    if (!table || table.schema !== schema)
        return 'No exact declaration for ' + schema + '.' + name + ' in the supplied DDL.';
    var i = from + 4;
    var alias = null;
    if (i < tokens.length) {
        if (tokens[i].u === 'AS')
            i++;
        alias = impactIdentifier(tokens[i++]);
        if (!alias || i !== tokens.length)
            return unsupported;
    }
    var columns = [];
    i = 1;
    while (i < from) {
        var part = impactIdentifier(tokens[i]);
        if (!part)
            return unsupported;
        if (((_b = tokens[i + 1]) === null || _b === void 0 ? void 0 : _b.v) === '.') {
            if (((_c = tokens[i + 3]) === null || _c === void 0 ? void 0 : _c.v) === '.') {
                if (alias || part !== schema || impactIdentifier(tokens[i + 2]) !== name)
                    return 'Qualifier does not match the declared source.';
                i += 4;
            }
            else {
                if (part !== (alias || name))
                    return 'Qualifier does not match the table or its alias.';
                i += 2;
            }
        }
        var token = tokens[i++];
        var columnName = impactIdentifier(token);
        if (!columnName)
            return unsupported;
        var column = table.columns.find(function (c) { return c.name === columnName; });
        if (!column)
            return 'No exact column ' + columnName + ' in ' + table.name + '. Check spelling and case.';
        columns.push({ column: column, span: { start: token.pos, end: token.end } });
        if (i < from && tokens[i].v !== ',') {
            if (tokens[i].u === 'AS')
                i++;
            if (!impactIdentifier(tokens[i++]))
                return unsupported;
        }
        if (i === from)
            break;
        if (tokens[i++].v !== ',' || i >= from)
            return unsupported;
    }
    return { table: table, columns: columns };
}
/* A standalone GO or semicolon can separate consumers. Never split a
   module body into seemingly independent SELECTs or follow a USE directive. */
function* impactStatements(tokens) {
    var start = 0;
    for (var i = 0; i < tokens.length; i++) {
        var t = tokens[i];
        var go = t.u === 'GO' && t.nl && (!tokens[i + 1] || tokens[i + 1].nl);
        if (t.v !== ';' && !go)
            continue;
        if (i > start)
            yield tokens.slice(start, i);
        start = i + 1;
    }
    if (start < tokens.length)
        yield tokens.slice(start);
}
//# sourceMappingURL=uses.js.map