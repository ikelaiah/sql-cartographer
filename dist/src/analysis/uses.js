"use strict";
function impactIdentifier(token) {
    if (!token || token.type !== 'word')
        return null;
    if (token.v.startsWith('[') && token.v.endsWith(']'))
        return token.v.slice(1, -1).replace(/\]\]/g, ']');
    if (!/^[A-Za-z_][A-Za-z_0-9$]*$/.test(token.v) ||
        /^(SELECT|FROM|AS|DISTINCT|ALL|TOP|INTO|WHERE|JOIN|LEFT|RIGHT|FULL|INNER|OUTER|CROSS|ON|GROUP|BY|ORDER|HAVING|UNION|EXCEPT|INTERSECT|WITH|GO|NULL|FOR|OPTION|END|BEGIN|EXEC|USE|OFFSET|FETCH|APPLY|ASC|DESC|AND|OR|IS|NOT|IN|LIKE|BETWEEN|SET|VALUES|UPDATE|INSERT|DELETE|OUTPUT|DEFAULT)$/.test(token.u))
        return null;
    return token.v;
}
function impactSpan(tokens) {
    return { start: tokens[0].pos, end: tokens[tokens.length - 1].end };
}
/* The shared catalogue folds case and strips quoting. Require a second,
   component-wise check before promoting a candidate to exact evidence. */
function impactCatalogueName(raw) {
    var _a;
    var tokens = tokenize(raw);
    if (((_a = tokens.diagnostics) === null || _a === void 0 ? void 0 : _a.length) || tokens.length !== 1 && tokens.length !== 3)
        return null;
    if (tokens.length === 3 && tokens[1].v !== '.')
        return null;
    var parts = tokens.filter(function (_, i) { return i % 2 === 0; }).map(impactIdentifier);
    return parts.every(function (p) { return p && !p.includes('.'); }) ? parts.join('.') : null;
}
function impactRelation(name, tables, cat) {
    var table = tables.get(name);
    var conflict = 'Conflicting or inexact catalogue identity for ' + name + '.';
    if (cat) {
        var key = normalizeCatalogueName(name);
        var candidate = cat.byName[key] || cat.bySynonym[key];
        if (cat.conflicts[key] === 1)
            return conflict;
        if (candidate) {
            var canonical = impactCatalogueName(candidate.name);
            if (!canonical || cat.conflicts[normalizeCatalogueName(canonical)] === 1 ||
                (candidate.kind !== 'TABLE' && candidate.kind !== 'VIEW' && candidate.kind !== 'OTHER'))
                return conflict;
            var synonym = canonical !== name;
            if (synonym && (table || !candidate.synonyms.some(function (s) { return impactCatalogueName(s) === name; })))
                return conflict;
            table = tables.get(canonical);
            if (!table || !table.schema || canonical.split('.').length !== 2 ||
                candidate.kind !== 'OTHER' && candidate.kind !== table.kind.toUpperCase())
                return conflict;
            return { table: table, name: name, evidence: synonym ? 'Catalogue synonym ' + name + ' → ' + canonical : 'Catalogue · ' + canonical };
        }
    }
    if (!table || !table.schema || name.split('.').length !== 2) {
        return 'No exact declaration for ' + name + '. Use schema-qualified names and match the DDL spelling.';
    }
    return { table: table, name: name };
}
/* Split clause items without treating commas inside calls as separators. */
function impactItems(tokens) {
    var items = [], start = 0, depth = 0;
    tokens.forEach(function (t, i) {
        if (t.v === '(')
            depth++;
        if (t.v === ')')
            depth--;
        if (!depth && t.v === ',') {
            items.push(tokens.slice(start, i));
            start = i + 1;
        }
    });
    items.push(tokens.slice(start));
    return items;
}
/* Identify a projected name before binding the FROM sources. Only a
   simple column can carry an unchanged value into that output. */
function impactProjection(item) {
    var expr = item, alias;
    if (item.length > 1) {
        var last = item[item.length - 1], previous = item[item.length - 2];
        if (impactIdentifier(item[0]) && item[1].v === '=') {
            alias = item[0];
            expr = item.slice(2);
        }
        else if (impactIdentifier(last) && (previous.u === 'AS' || previous.v === ')' || previous.type === 'num' ||
            previous.type === 'str' || previous.u === 'NULL' || previous.v.startsWith('@') || impactIdentifier(previous))) {
            alias = last;
            expr = item.slice(0, previous.u === 'AS' ? -2 : -1);
        }
    }
    var simple = expr.length % 2 === 1 && expr.length <= 5 && expr.every(function (t, i) {
        return i % 2 ? t.v === '.' : !!impactIdentifier(t);
    });
    var input = simple ? expr[expr.length - 1] : undefined;
    return { expr: expr, alias: alias, input: input, output: alias || input };
}
function bindImpactStatement(tokens, tables, cat) {
    var unsupported = 'Unsupported statement or scope. Use direct reads or named writes on declared tables.';
    var result = { uses: [], gaps: [] };
    var sources = [];
    var aliases = new Set();
    var i = 0;
    function current() { var _a; return ((_a = tokens[i]) === null || _a === void 0 ? void 0 : _a.u) || ''; }
    function take(word) {
        if (current() !== word)
            return false;
        i++;
        return true;
    }
    function gap(span, reason) { result.gaps.push({ span: span, reason: reason }); }
    function use(source, span, role, column) {
        result.uses.push(Object.assign(Object.assign({}, span), { table: source.table, role: role, column: column, evidence: source.evidence }));
    }
    function source(role) {
        var start = i;
        var name = impactIdentifier(tokens[i++]);
        if (!name || name.includes('.'))
            return unsupported;
        if (take('.')) {
            var part = impactIdentifier(tokens[i++]);
            if (!part || part.includes('.') || current() === '.')
                return unsupported;
            name += '.' + part;
        }
        var relation = impactRelation(name, tables, cat);
        if (typeof relation === 'string')
            return relation;
        if (relation.table.kind === 'view' && role !== 'Table read')
            return 'Writes through views need independent review.';
        use(relation, impactSpan(tokens.slice(start, i)), role);
        if (role === 'Table read') {
            var explicit = take('AS');
            var alias = impactIdentifier(tokens[i]);
            if (explicit && !alias)
                return unsupported;
            if (alias) {
                relation.alias = alias;
                i++;
            }
        }
        var exposed = relation.alias || name.split('.').pop();
        if (sources.some(function (s) { return (s.alias || s.name.split('.').pop()) === exposed; })) {
            return 'Duplicate source names need distinct table aliases.';
        }
        sources.push(relation);
        return undefined;
    }
    function reference(parts, token, role) {
        var column = impactIdentifier(token);
        var span = { start: token.pos, end: token.end };
        var matches = sources.filter(function (s) {
            if (!parts.length)
                return true;
            if (s.alias)
                return parts.length === 1 && parts[0] === s.alias;
            return parts.join('.') === (parts.length === 1 ? s.name.split('.').pop() : s.name);
        });
        if (role === 'Wildcard') {
            if (!matches.length)
                gap(span, 'The wildcard source is unknown.');
            for (const s of matches)
                use(s, span, role);
            return;
        }
        if (!column) {
            gap(span, 'Expected a named column.');
            return;
        }
        if (!parts.length && aliases.has(column) && role === 'Ordering') {
            gap(span, 'An ORDER BY alias may name a projected output. No column binding assumed.');
            return;
        }
        var bound = matches.filter(function (s) { return s.table.columns.some(function (c) { return c.name === column; }); });
        if (bound.length !== 1) {
            result.gaps.push({ span: span, lookup: bound.length ? 'ambiguous' : 'missing',
                reason: bound.length ? 'Ambiguous column ' + column + '. Qualify it with a table alias.' :
                    'No exact source for ' + column + '. Check the qualifier, spelling and case.' });
            return;
        }
        use(bound[0], span, role, column);
    }
    function expression(expr, role) {
        var _a, _b;
        if (!expr.length)
            return;
        if (role === 'Ordering' && /^(ASC|DESC)$/.test(expr[expr.length - 1].u))
            expr = expr.slice(0, -1);
        if (role === 'Ordering' && expr.length === 1 && expr[0].type === 'num') {
            gap(impactSpan(expr), 'ORDER BY position depends on the projection order.');
            return;
        }
        if (role === 'Projection') {
            var projection = impactProjection(expr);
            if (projection.alias)
                aliases.add(impactIdentifier(projection.alias));
            expr = projection.expr;
        }
        for (var j = 0; j < expr.length; j++) {
            var t = expr[j];
            if (t.v === '*') {
                if (role === 'Projection' && expr.length === 1)
                    reference([], t, 'Wildcard');
                // Multiplication and COUNT(*) have no implicit column binding.
                continue;
            }
            if (t.type !== 'word' || t.v.startsWith('@') || /^(AND|OR|IS|NOT|IN|LIKE|BETWEEN|NULL|DEFAULT|DISTINCT|ALL)$/.test(t.u))
                continue;
            if (((_a = expr[j + 1]) === null || _a === void 0 ? void 0 : _a.v) === '(') {
                if (!/^(COUNT|COUNT_BIG|SUM|AVG|MIN|MAX|ABS|COALESCE|ISNULL)$/.test(t.u)) {
                    gap({ start: t.pos, end: t.end }, 'Unsupported function. Its argument bindings are unknown.');
                    var depth = 0;
                    do {
                        j++;
                        if (expr[j].v === '(')
                            depth++;
                        if (expr[j].v === ')')
                            depth--;
                    } while (depth && j + 1 < expr.length);
                }
                continue;
            }
            var parts = [];
            while (((_b = expr[j + 1]) === null || _b === void 0 ? void 0 : _b.v) === '.' && expr[j + 2]) {
                parts.push(impactIdentifier(expr[j]) || '');
                j += 2;
            }
            var end = expr[j];
            if (end.v === '*' && role === 'Projection')
                reference(parts, end, 'Wildcard');
            else
                reference(parts, end, role);
        }
    }
    function clause(role) {
        var start = i;
        while (i < tokens.length && !/^(JOIN|LEFT|RIGHT|FULL|INNER|CROSS|WHERE|GROUP|ORDER|HAVING|UNION|EXCEPT|INTERSECT|OPTION|OFFSET|FOR|OUTPUT)$/.test(current()))
            i++;
        if (start === i)
            return false;
        for (const item of impactItems(tokens.slice(start, i))) {
            if (!item.length)
                return false;
            expression(item, role);
        }
        return true;
    }
    if (tokens[0].u === 'EXEC' || tokens[0].u === 'EXECUTE')
        return 'EXEC may have a dynamic target. Its dependencies are unknown.';
    if (tokens[0].u === 'SELECT' && tokens.some(function (t, j) { var _a; return t.v === '.' && ((_a = tokens[j + 2]) === null || _a === void 0 ? void 0 : _a.v) === '('; })) {
        return 'Qualified function calls require a verified signature.';
    }
    if (tokens.slice(1).some(function (t) { return /^(SELECT|INSERT|UPDATE|DELETE|MERGE|WITH|EXEC|EXECUTE)$/.test(t.u); }))
        return unsupported;
    if (take('SELECT')) {
        if (!take('DISTINCT'))
            take('ALL');
        var from = tokens.findIndex(function (t) { return t.u === 'FROM'; });
        if (from <= i || tokens.slice(i, from).some(function (t) { return /^(TOP|INTO|OVER)$/.test(t.u); }))
            return unsupported;
        var projections = impactItems(tokens.slice(i, from));
        i = from + 1;
        var error = source('Table read');
        if (error)
            return error;
        while (/^(JOIN|LEFT|RIGHT|FULL|INNER|CROSS)$/.test(current())) {
            var cross = take('CROSS');
            if (!cross && !take('INNER') && (take('LEFT') || take('RIGHT') || take('FULL')))
                take('OUTER');
            if (!take('JOIN'))
                return unsupported;
            error = source('Table read');
            if (error)
                return error;
            if (!cross && (!take('ON') || !clause('Join')))
                return unsupported;
        }
        for (const item of projections) {
            if (!item.length)
                return unsupported;
            expression(item, 'Projection');
        }
        if (take('WHERE') && !clause('Filter'))
            return unsupported;
        if (take('GROUP') && (!take('BY') || !clause('Grouping')))
            return unsupported;
        if (take('HAVING') && !clause('Having'))
            return unsupported;
        if (take('ORDER') && (!take('BY') || !clause('Ordering')))
            return unsupported;
    }
    else if (take('UPDATE')) {
        var updateError = source('Update');
        if (updateError)
            return updateError;
        if (!take('SET'))
            return unsupported;
        var start = i;
        while (i < tokens.length && current() !== 'WHERE') {
            if (/^(FROM|OUTPUT)$/.test(current()))
                return unsupported;
            i++;
        }
        for (const assignment of impactItems(tokens.slice(start, i))) {
            if (assignment.length < 3 || !impactIdentifier(assignment[0]) || assignment[1].v !== '=')
                return unsupported;
            reference([], assignment[0], 'Update');
            expression(assignment.slice(2), 'Assignment input');
        }
        if (take('WHERE') && !clause('Filter'))
            return unsupported;
    }
    else if (take('INSERT')) {
        take('INTO');
        var insertError = source('Insert');
        if (insertError)
            return insertError;
        if (take('(')) {
            do {
                if (!impactIdentifier(tokens[i]))
                    return unsupported;
                reference([], tokens[i++], 'Insert');
            } while (take(','));
            if (!take(')'))
                return unsupported;
        }
        else {
            // A value position is not a proven reference to a named column.
            var tableUse = result.uses[0];
            use(sources[0], { start: tableUse.start, end: tableUse.end }, 'Positional insert');
        }
        if (!take('VALUES') || current() !== '(' || tokens[tokens.length - 1].v !== ')')
            return unsupported;
        if (tokens.slice(i).some(function (t) { return t.type === 'word' && !/^(NULL|DEFAULT|@.*)$/.test(t.u); }))
            return unsupported;
        i = tokens.length;
    }
    else if (take('DELETE')) {
        take('FROM');
        var deleteError = source('Delete');
        if (deleteError)
            return deleteError;
        if (take('WHERE') && !clause('Filter'))
            return unsupported;
    }
    else
        return unsupported;
    if (i !== tokens.length)
        return unsupported;
    result.uses.sort(function (a, b) { return a.start - b.start; });
    return result;
}
/* Preserve absolute token positions across batch and statement boundaries. */
function* impactBatches(tokens) {
    var batch = 0;
    for (var i = 0; i <= tokens.length; i++) {
        var t = tokens[i];
        if (t && !(t.u === 'GO' && t.nl && (!tokens[i + 1] || tokens[i + 1].nl)))
            continue;
        var body = tokens.slice(batch, i);
        batch = i + 1;
        while (body.length && body[body.length - 1].v === ';')
            body.pop();
        if (body.length)
            yield body;
    }
}
function* impactStatements(body) {
    var start = 0;
    for (var j = 0; j <= body.length; j++) {
        if (j < body.length && body[j].v !== ';')
            continue;
        if (j > start)
            yield body.slice(start, j);
        start = j + 1;
    }
}
//# sourceMappingURL=uses.js.map