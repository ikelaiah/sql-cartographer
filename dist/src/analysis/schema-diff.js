"use strict";
function comparisonName(token) {
    var name = impactIdentifier(token);
    if (!token || !name || name.length > 128 || name.trim() !== name || /[.]|\s{2}|[^\S ]/.test(name))
        return null;
    if (token.v[0] !== '[' && IMPACT_RESERVED.has(token.u))
        return null;
    return name;
}
/* Only an isolated, balanced CREATE TABLE can be quarantined locally.
   Reject unknown batches, trailing operations and malformed boundaries. */
function* comparisonSnapshot(input) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    var result = Object.assign(Object.assign({}, input), { tables: new Map() });
    var tokens = tokenize(input.text);
    function block(reason) {
        result.blocked = reason;
        return result;
    }
    if ((_a = tokens.diagnostics) === null || _a === void 0 ? void 0 : _a.length)
        return block(tokens.diagnostics[0].message);
    function separator(i) {
        var t = tokens[i];
        return t.v === ';' || t.u === 'GO' && t.nl && (!tokens[i + 1] || tokens[i + 1].nl);
    }
    var i = 0;
    while (i < tokens.length) {
        if (separator(i)) {
            i++;
            continue;
        }
        var start = tokens[i].pos;
        if (tokens[i].u !== 'CREATE' || ((_b = tokens[i + 1]) === null || _b === void 0 ? void 0 : _b.u) !== 'TABLE') {
            return block('Supply CREATE TABLE snapshots only. Migration scripts and other statements cannot be compared.');
        }
        var schema = comparisonName(tokens[i + 2]), name = comparisonName(tokens[i + 4]);
        if (!schema || ((_c = tokens[i + 3]) === null || _c === void 0 ? void 0 : _c.v) !== '.' || !name || ((_d = tokens[i + 5]) === null || _d === void 0 ? void 0 : _d.v) !== '(') {
            return block('Use schema-qualified tables with explicit column lists, such as dbo.Student (Id INT).');
        }
        var table = { name: schema + '.' + name, span: { start: start, end: start }, columns: new Map() };
        var key = table.name.toUpperCase();
        i += 6;
        var primary = false;
        while (i < tokens.length) {
            var first = tokens[i], column = comparisonName(first);
            var end = i, depth = 0;
            while (end < tokens.length) {
                var value = tokens[end].v;
                if (!depth && (value === ',' || value === ')'))
                    break;
                if (value === ';' || tokens[end].u === 'GO')
                    return block('Unexpected statement boundary inside a table.');
                if (value === '(')
                    depth++;
                if (value === ')')
                    depth--;
                end++;
            }
            if (end === i || end === tokens.length)
                return block('Incomplete column list. Check commas and parentheses.');
            var valid = !!column && /^(INT|INTEGER|BIGINT)$/.test(tokens[i + 1].u);
            var next = i + 2;
            if (((_e = tokens[next]) === null || _e === void 0 ? void 0 : _e.u) === 'NOT' && ((_f = tokens[next + 1]) === null || _f === void 0 ? void 0 : _f.u) === 'NULL')
                next += 2;
            else if (((_g = tokens[next]) === null || _g === void 0 ? void 0 : _g.u) === 'NULL')
                next++;
            if (((_h = tokens[next]) === null || _h === void 0 ? void 0 : _h.u) === 'PRIMARY' && ((_j = tokens[next + 1]) === null || _j === void 0 ? void 0 : _j.u) === 'KEY') {
                if (primary || ((_k = tokens[i + 2]) === null || _k === void 0 ? void 0 : _k.u) === 'NULL')
                    valid = false;
                primary = true;
                next += 2;
            }
            if (!column || !valid || next !== end) {
                table.issue = 'Unsupported column list. Use INT, INTEGER or BIGINT with optional nullability and inline PRIMARY KEY.';
            }
            else if (table.columns.has(column.toUpperCase())) {
                table.issue = 'Duplicate or case-conflicting column declarations.';
            }
            else {
                table.columns.set(column.toUpperCase(), { name: column, span: { start: first.pos, end: first.end } });
            }
            i = end + 1;
            if (tokens[end].v === ')') {
                table.span.end = tokens[end].end;
                break;
            }
        }
        if (!table.span.end || i < tokens.length && !separator(i)) {
            return block('Separate complete CREATE TABLE statements with a semicolon or GO on its own line.');
        }
        if (result.tables.has(key))
            table.issue = 'Duplicate or case-conflicting table declarations.';
        result.tables.set(key, table);
        yield;
    }
    if (!result.tables.size)
        return block('Supply at least one declared table.');
    return result;
}
/* Fold only for collision detection. A difference requires exact parent
   identity and evidence of absence on the opposite side. */
function* compareSchemaColumns(left, right, sameScope) {
    var before = yield* comparisonSnapshot(left);
    var after = yield* comparisonSnapshot(right);
    var groups = [];
    var counts = { matched: 0, retained: 0, added: 0, removed: 0, gaps: 0 };
    var blocked = !sameScope ? 'Confirm a shared database scope.' :
        before.blocked ? 'Before · ' + before.blocked : after.blocked ? 'After · ' + after.blocked : '';
    if (!blocked) {
        var keys = new Set([...before.tables.keys(), ...after.tables.keys()]);
        for (const key of Array.from(keys).sort()) {
            yield;
            var a = before.tables.get(key), b = after.tables.get(key);
            var group = { name: (a || b).name, before: a, after: b, differences: [] };
            groups.push(group);
            if ((a === null || a === void 0 ? void 0 : a.issue) || (b === null || b === void 0 ? void 0 : b.issue) || !a || !b || a.name !== b.name) {
                group.issue = (a === null || a === void 0 ? void 0 : a.issue) ? 'Before · ' + a.issue : (b === null || b === void 0 ? void 0 : b.issue) ? 'After · ' + b.issue :
                    !a ? 'Unpaired table · After only' : !b ? 'Unpaired table · Before only' :
                        'Table spelling differs by case. Check both declarations.';
                counts.gaps++;
                continue;
            }
            counts.matched++;
            var names = new Set([...a.columns.keys(), ...b.columns.keys()]);
            for (const name of Array.from(names).sort()) {
                var oldColumn = a.columns.get(name), newColumn = b.columns.get(name);
                var verdict;
                if (oldColumn && newColumn) {
                    if (oldColumn.name === newColumn.name) {
                        counts.retained++;
                        continue;
                    }
                    verdict = 'Case conflict';
                }
                else if (oldColumn)
                    verdict = after.complete ? 'Removed' : 'Only in Before';
                else
                    verdict = before.complete ? 'Added' : 'Only in After';
                if (verdict === 'Added')
                    counts.added++;
                else if (verdict === 'Removed')
                    counts.removed++;
                else
                    counts.gaps++;
                group.differences.push({ before: oldColumn, after: newColumn, verdict: verdict });
            }
        }
    }
    return { before: before, after: after, groups: groups, counts: counts, blocked: blocked };
}
//# sourceMappingURL=schema-diff.js.map