"use strict";
function keyTuple(tokens, start, dialect, directed = false) {
    var _a, _b, _c, _d;
    if (((_a = tokens[start]) === null || _a === void 0 ? void 0 : _a.v) !== '(')
        return null;
    var columns = [], directions = [];
    var i = start + 1;
    while (i < tokens.length) {
        var name = comparisonName(tokens[i++], dialect);
        if (!name || columns.includes(name))
            return null;
        columns.push(name);
        if (directed) {
            directions.push(/^(ASC|DESC)$/.test((_b = tokens[i]) === null || _b === void 0 ? void 0 : _b.u) ? tokens[i++].u : 'ASC');
        }
        if (((_c = tokens[i]) === null || _c === void 0 ? void 0 : _c.v) === ')')
            return { columns: columns, directions: directions, end: i + 1 };
        if (((_d = tokens[i++]) === null || _d === void 0 ? void 0 : _d.v) !== ',')
            return null;
    }
    return null;
}
function readConstraint(item, dialect, inline, sqliteMain = false) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r;
    var i = 0, name;
    if (((_a = item[i]) === null || _a === void 0 ? void 0 : _a.u) === 'CONSTRAINT') {
        name = comparisonName(item[1], dialect) || undefined;
        i += 2;
    }
    var word = (_b = item[i]) === null || _b === void 0 ? void 0 : _b.u;
    var key = { kind: word === 'PRIMARY' ? 'Primary key' : word === 'UNIQUE' ? 'Unique constraint' : 'Foreign key',
        origin: inline ? 'inline' : 'table', name: name, span: impactSpan(item), columns: inline ? [inline] : [], directions: [] };
    function gap(reason) { key.issue = reason; return key; }
    if (item[0].u === 'CONSTRAINT' && !name)
        return gap('Unsupported constraint name');
    if (word === 'PRIMARY' || word === 'FOREIGN' && !inline) {
        if (((_c = item[i + 1]) === null || _c === void 0 ? void 0 : _c.u) !== 'KEY')
            return gap('Expected KEY');
        i += 2;
    }
    else if (word === 'UNIQUE')
        i++;
    else if (!inline || word !== 'REFERENCES')
        return gap('Unsupported constraint');
    if (!inline) {
        var local = keyTuple(item, i, dialect);
        if (!local)
            return gap('Invalid or unsupported key columns');
        key.columns = local.columns;
        i = local.end;
    }
    if (key.kind === 'Foreign key') {
        if (((_d = item[i++]) === null || _d === void 0 ? void 0 : _d.u) !== 'REFERENCES')
            return gap('Missing REFERENCES');
        var schema = comparisonName(item[i], dialect), table = comparisonName(item[i + 2], dialect);
        if (sqliteMain && dialect === 'sqlite') {
            if (!schema || ((_e = item[i + 1]) === null || _e === void 0 ? void 0 : _e.v) === '.')
                return gap('Use an unqualified SQLite reference in main');
            key.target = 'main.' + schema;
            i++;
        }
        else {
            if (!schema || ((_f = item[i + 1]) === null || _f === void 0 ? void 0 : _f.v) !== '.' || !table)
                return gap('Use a schema-qualified target');
            key.target = schema + '.' + table;
            i += 3;
        }
        if (((_g = item[i]) === null || _g === void 0 ? void 0 : _g.v) === '(') {
            var referenced = keyTuple(item, i, dialect);
            if (!referenced)
                return gap('Invalid referenced columns');
            key.remote = referenced.columns;
            i = referenced.end;
        }
        else
            key.implicit = true;
        while (((_h = item[i]) === null || _h === void 0 ? void 0 : _h.u) === 'ON') {
            var event = (_j = item[i + 1]) === null || _j === void 0 ? void 0 : _j.u, action = (_k = item[i + 2]) === null || _k === void 0 ? void 0 : _k.u;
            i += 3;
            if (action === 'SET' || action === 'NO')
                action += ' ' + ((_l = item[i++]) === null || _l === void 0 ? void 0 : _l.u);
            if (!/^(CASCADE|SET NULL|SET DEFAULT|NO ACTION|RESTRICT)$/.test(action) ||
                dialect === 'tsql' && action === 'RESTRICT')
                return gap('Unsupported referential action');
            if (event === 'UPDATE' && !key.onUpdate)
                key.onUpdate = action;
            else if (event === 'DELETE' && !key.onDelete)
                key.onDelete = action;
            else
                return gap('Invalid or repeated referential action');
        }
    }
    if (dialect === 'postgres' || dialect === 'sqlite' && key.kind === 'Foreign key') {
        if (((_m = item[i]) === null || _m === void 0 ? void 0 : _m.u) === 'NOT' && ((_o = item[i + 1]) === null || _o === void 0 ? void 0 : _o.u) === 'DEFERRABLE') {
            key.deferral = 'NOT DEFERRABLE';
            i += 2;
        }
        else if (((_p = item[i]) === null || _p === void 0 ? void 0 : _p.u) === 'DEFERRABLE') {
            key.deferral = 'DEFERRABLE';
            i++;
        }
        if (((_q = item[i]) === null || _q === void 0 ? void 0 : _q.u) === 'INITIALLY' && /^(IMMEDIATE|DEFERRED)$/.test((_r = item[i + 1]) === null || _r === void 0 ? void 0 : _r.u)) {
            if (item[i + 1].u === 'DEFERRED' && key.deferral !== 'DEFERRABLE')
                return gap('Unclear deferral mode');
            key.deferral = (key.deferral ? key.deferral + ' ' : '') + 'INITIALLY ' + item[i + 1].u;
            i += 2;
        }
    }
    return i === item.length ? key : gap('Unsupported key options');
}
/* Split only top-level clauses. An inline REFERENCES target may contain
   parentheses and SET NULL or SET DEFAULT belongs to its action. */
function readColumnKeys(table, item, name, dialect, sqliteMain = false) {
    var _a, _b, _c;
    var fields = [], depth = 0, primary = false;
    for (var i = 0; i < item.length;) {
        var token = item[i];
        if (!depth && i >= 2 && /^(PRIMARY|UNIQUE|REFERENCES|CONSTRAINT)$/.test(token.u)) {
            var start = i;
            if (token.u === 'CONSTRAINT')
                i += 2;
            var kind = (_a = item[i]) === null || _a === void 0 ? void 0 : _a.u;
            if (!/^(PRIMARY|UNIQUE|REFERENCES)$/.test(kind)) {
                // Keep unsupported column clauses opaque, but continue looking for
                // separately declared keys outside their expressions.
                fields = fields.concat(item.slice(start, i));
                continue;
            }
            i++;
            while (i < item.length) {
                var word = item[i].u;
                if (!depth && (/^(PRIMARY|UNIQUE|REFERENCES|CONSTRAINT)$/.test(word) ||
                    word === 'NOT' && ((_b = item[i + 1]) === null || _b === void 0 ? void 0 : _b.u) === 'NULL' || /^(NULL|DEFAULT)$/.test(word) && item[i - 1].u !== 'SET'))
                    break;
                if (word === '(')
                    depth++;
                if (word === ')')
                    depth--;
                i++;
            }
            var key = readConstraint(item.slice(start, i), dialect, name, sqliteMain);
            table.keys.push(key);
            if (key.kind === 'Primary key' && !key.issue)
                primary = true;
        }
        else {
            if (token.v === '(')
                depth++;
            if (token.v === ')')
                depth--;
            fields.push(token);
            i++;
        }
    }
    var column = comparisonColumn(name, fields, table.columns.size + 1, dialect);
    column.declaration = impactSpan(item);
    column.primary = primary;
    if (primary && ((_c = column.facts.Nullability) === null || _c === void 0 ? void 0 : _c.value) === 'NULL')
        column.issue = 'Check explicit NULL on a primary key';
    return column;
}
/* An opaque index still owns its source range and its table. */
function readIndex(item, dialect) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    var i = 1, unique = ((_a = item[i]) === null || _a === void 0 ? void 0 : _a.u) === 'UNIQUE';
    if (unique)
        i++;
    var options = i;
    while (/^(CLUSTERED|NONCLUSTERED|COLUMNSTORE)$/.test((_b = item[i]) === null || _b === void 0 ? void 0 : _b.u))
        i++;
    if (((_c = item[i]) === null || _c === void 0 ? void 0 : _c.u) !== 'INDEX')
        return null;
    var limited = i !== options;
    i++;
    if (((_d = item[i]) === null || _d === void 0 ? void 0 : _d.u) === 'IF' && ((_e = item[i + 1]) === null || _e === void 0 ? void 0 : _e.u) === 'NOT' && ((_f = item[i + 2]) === null || _f === void 0 ? void 0 : _f.u) === 'EXISTS') {
        limited = true;
        i += 3;
    }
    var name = comparisonName(item[i++], dialect);
    // SQLite qualifies the index itself, with the owner in the same schema.
    var namespace = null;
    if (dialect === 'sqlite' && name && ((_g = item[i]) === null || _g === void 0 ? void 0 : _g.v) === '.') {
        namespace = name;
        name = comparisonName(item[i + 1], dialect);
        i += 2;
    }
    if (!name || ((_h = item[i++]) === null || _h === void 0 ? void 0 : _h.u) !== 'ON')
        return null;
    var schema = namespace || comparisonName(item[i], dialect);
    var table = comparisonName(item[namespace ? i : i + 2], dialect);
    if (!schema || !table || (!namespace && ((_j = item[i + 1]) === null || _j === void 0 ? void 0 : _j.v) !== '.'))
        return null;
    i += namespace ? 1 : 3;
    var tuple = keyTuple(item, i, dialect, true);
    var key = { kind: 'Index', origin: 'index', name: name, span: impactSpan(item), unique: unique,
        columns: (tuple === null || tuple === void 0 ? void 0 : tuple.columns) || [], directions: (tuple === null || tuple === void 0 ? void 0 : tuple.directions) || [] };
    if (!tuple)
        key.issue = 'Expression or unsupported index columns';
    else if (((_k = item[tuple.end]) === null || _k === void 0 ? void 0 : _k.u) === 'WHERE')
        key.issue = 'Filtered index (WHERE)';
    else if (((_l = item[tuple.end]) === null || _l === void 0 ? void 0 : _l.u) === 'INCLUDE')
        key.issue = 'Included columns (INCLUDE)';
    else if (limited || tuple.end !== item.length)
        key.issue = 'Unsupported index options';
    return { owner: schema + '.' + table, key: key };
}
// A key contained in the equality columns caps matches, regardless of
// predicate order. A key requiring even one additional column cannot.
function coveringUniqueKey(table, columns) {
    return table.keys.find(k => !k.issue && (k.kind === 'Primary key' || k.kind === 'Unique constraint' || k.unique) &&
        k.columns.length > 0 && k.columns.every(name => columns.has(name)));
}
function validateDeclaredKeys(snapshot) {
    var _a;
    function present(table, names) {
        return names.every(function (name) { var _a; return ((_a = table.columns.get(name.toUpperCase())) === null || _a === void 0 ? void 0 : _a.name) === name; });
    }
    for (const table of snapshot.tables.values()) {
        var named = new Map();
        for (const key of table.keys) {
            if (key.name) {
                var id = (key.kind === 'Index' ? 'index:' : 'constraint:') + key.name.toUpperCase();
                var previous = named.get(id);
                if (previous)
                    previous.issue = key.issue = 'Duplicate or case-conflicting declaration name';
                named.set(id, key);
            }
            if (!key.issue && !present(table, key.columns))
                key.issue = 'Missing or ambiguous local column';
        }
        if (table.keys.filter(function (k) { return k.kind === 'Primary key'; }).length > 1)
            table.issue = 'Multiple primary keys.';
    }
    // Resolve after both columns and candidate keys exist, including cycles.
    for (const table of snapshot.tables.values()) {
        for (const key of table.keys) {
            if (key.issue || key.kind !== 'Foreign key' || !key.target)
                continue;
            var target = snapshot.tables.get(key.target.toUpperCase());
            if (!target || target.name !== key.target || target.issue || target.kind !== 'table') {
                key.issue = 'Missing or ambiguous referenced table';
                continue;
            }
            var candidates = target.keys.filter(function (k) {
                return !k.issue && (k.kind === 'Primary key' || k.kind === 'Unique constraint' || k.unique);
            });
            if (key.implicit)
                key.remote = (_a = candidates.find(function (k) { return k.kind === 'Primary key'; })) === null || _a === void 0 ? void 0 : _a.columns;
            if (!key.remote || key.remote.length !== key.columns.length || !present(target, key.remote)) {
                key.issue = 'Missing or mismatched referenced columns';
            }
            else if (!candidates.some(function (k) {
                return k.columns.length === key.remote.length &&
                    k.columns.every(function (c, i) { return c === key.remote[i]; });
            })) {
                key.issue = 'No supported target key for this tuple';
            }
        }
    }
}
//# sourceMappingURL=key-facts.js.map