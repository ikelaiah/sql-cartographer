"use strict";
function impactFold(name, dialect, quoted) {
    if (dialect === 'sqlite' || !quoted && dialect === 'postgres')
        return name.toLowerCase();
    if (!quoted && dialect === 'db2')
        return name.toUpperCase();
    return name;
}
/* Normalize only freshly tokenized words. Keep original offsets and keyword
   tags, so evidence still addresses the unchanged text. Brackets are the
   binder's internal representation for an already delimited component. */
function impactTokens(text, dialect) {
    var tokens = tokenize(text);
    for (const token of tokens) {
        if (token.type !== 'word')
            continue;
        var quote = token.v[0];
        if (quote === '[' || quote === '"' || quote === '`') {
            if (quote !== (dialect === 'tsql' ? '[' : '"'))
                return 'Unsupported identifier delimiter for this dialect.';
            var value = quote === '[' ? token.v.slice(1, -1).replace(/\]\]/g, ']') : token.v.slice(1, -1).replace(/""/g, '"');
            if (!value || value.includes('.') || dialect !== 'tsql' && /[^ -~]/.test(value)) {
                return 'Use individual identifier components without embedded dots or unsupported characters.';
            }
            token.v = '[' + impactFold(value, dialect, true).replace(/\]/g, ']]') + ']';
        }
        else if (dialect !== 'tsql') {
            if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(token.v) || dialect === 'db2' && quote === '_') {
                return 'Unsupported identifier, parameter or temporary scope for this dialect.';
            }
            token.v = impactFold(token.v, dialect, false);
        }
    }
    return tokens;
}
/* Use a conservative common subset for proposed bare names. Delimit
   reserved words rather than guessing a server version's keyword rules. */
const IMPACT_RESERVED = new Set(('ADD ALTER ANY AUTHORIZATION BACKUP BREAK CASCADE CASE CAST CHECK CLOSE CLUSTER COLUMN COMMIT CONSTRAINT CONTINUE ' +
    'CREATE CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER CURSOR DATABASE DEALLOCATE DECLARE DEFERRABLE ' +
    'DENY DROP ELSE ESCAPE EXECUTE EXISTS EXPLAIN FALSE FOREIGN FUNCTION GRANT IDENTITY IF INDEX KEY LIMIT MERGE NATURAL ' +
    'OPEN OVER PARTITION PERCENT PIVOT PRIMARY PRINT PROC PROCEDURE PUBLIC READ REFERENCES RENAME REPLACE RESTRICT RETURN ' +
    'RETURNING REVOKE ROLLBACK ROW ROWS SCHEMA SESSION_USER SOME SYSTEM_USER TABLE TEMP TEMPORARY THEN TO TRAN TRANSACTION ' +
    'TRIGGER TRUE TRUNCATE UNIQUE USER USING VIEW WHEN WHILE WINDOW CURRENT_SCHEMA OUT INOUT CALL INTERVAL COLLATE ' +
    'RECURSIVE MATERIALIZED ONLY VACUUM ATTACH DETACH PRAGMA REGEXP WITHOUT EXCLUSIVE CONFLICT RAISE ABORT ' +
    'INT INTEGER VARCHAR CHAR BOOLEAN REAL BIT NUMERIC DECIMAL SMALLINT DOUBLE BIGINT ARRAY ' +
    'ANALYZE CLUSTERED CUBE ROLLUP EXTERNAL CONVERT GENERATED DO BOTH FILTER OVERLAPS ' +
    'ILIKE LATERAL LOCALTIME LOCALTIMESTAMP READTEXT RECONFIGURE RESTORE ROWCOUNT SAVE SAVEPOINT THROW TRY ' +
    'TRAILING LEADING SYMMETRIC TABLESAMPLE UNPIVOT UPDATETEXT WAITFOR WRITETEXT CHECKPOINT INITIALLY').split(' '));
function impactNewName(raw, dialect) {
    var _a;
    var text = raw.trim();
    var tokens = impactTokens(text, dialect);
    if (typeof tokens === 'string' || ((_a = tokens.diagnostics) === null || _a === void 0 ? void 0 : _a.length) || tokens.length !== 1 ||
        tokens[0].pos !== 0 || tokens[0].end !== text.length)
        return null;
    var token = tokens[0], name = impactIdentifier(token);
    if (!name || name !== name.trim() || name.length > (dialect === 'postgres' ? 63 : 128) ||
        /[^ -~]|[.;<>/'\\]/.test(name) || /--/.test(name))
        return null;
    if (token.v[0] !== '[' && (IMPACT_RESERVED.has(token.u) || !/^[A-Za-z_][A-Za-z_0-9]*$/.test(name)))
        return null;
    return name;
}
function* impactScope(schema, selected, column, options, cat) {
    var _a, _b;
    var dialect = options.dialect || 'tsql';
    if (!['tsql', 'postgres', 'db2', 'sqlite'].includes(dialect))
        return 'Unknown SQL dialect.';
    if (cat && dialect !== 'tsql')
        return 'Remove the catalogue to check this dialect. Synonyms require T-SQL.';
    var tokens = impactTokens(schema.text, dialect);
    if (typeof tokens === 'string')
        return tokens;
    yield 0;
    // The diagram parser collects declarations and can skip later removals
    // or database switches. Check the same tokens used for binding.
    var positions = new Map();
    for (let index = 0; index < tokens.length; index++) {
        var token = tokens[index];
        if (/^(USE|DROP|RENAME|EXEC|EXECUTE|SP_RENAME)$/.test(token.u)) {
            return 'Supply a DDL snapshot for one database without drops, renames or execution statements.';
        }
        positions.set(token.pos, index);
    }
    var tables = new Map();
    var target, declaration;
    var selectedName = null;
    for (const [n, entity] of schema.entities.entries()) {
        if (n % IMPACT_BATCH_SIZE === 0)
            yield n;
        if (entity.kind !== 'table' || entity.unresolved || !entity.schema)
            continue;
        var start = positions.get(entity.span.start);
        if (start === undefined)
            continue;
        var i = start + 1;
        if (((_a = tokens[i]) === null || _a === void 0 ? void 0 : _a.u) !== 'TABLE')
            continue;
        i += ((_b = tokens[i + 1]) === null || _b === void 0 ? void 0 : _b.u) === 'IF' ? 4 : 1;
        var name = impactQualified(tokens, i);
        if (!name)
            continue;
        var table = { name: name, kind: 'table', schema: name.split('.')[0], columns: [] };
        if (entity === selected) {
            target = table;
            if (column === null)
                declaration = impactSpan(tokens.slice(i, i + 3));
        }
        for (const c of entity.columns) {
            var pos = positions.get(c.span.start);
            var t = pos === undefined ? undefined : tokens[pos];
            var col = impactIdentifier(t);
            if (!col || !t)
                continue;
            table.columns.push({ name: col });
            if (entity === selected && column === c.name) {
                selectedName = col;
                declaration = { start: t.pos, end: t.end };
            }
        }
        tables.set(name, table);
    }
    if (!target || !declaration)
        return 'The selected declaration is outside the supported identifier rules.';
    var scope = { dialect: dialect, tables: tables, target: target, column: selectedName };
    if (!options.rename)
        return scope;
    var value = impactNewName(options.rename.name, dialect);
    if (!value)
        return 'Enter one valid identifier. Delimit reserved words and omit the schema.';
    var current = selectedName || target.name.split('.')[1];
    if (value.toUpperCase() === current.toUpperCase())
        return 'Choose a different name. Case-only changes are unsupported.';
    var replacement = Object.assign({}, target);
    var after = target.name + '.' + value;
    if (selectedName !== null) {
        if (target.columns.some(function (c) { return c.name.toUpperCase() === value.toUpperCase(); })) {
            return 'That column name is already in use.';
        }
        replacement.columns = target.columns.map(function (c) { return c.name === selectedName ? { name: value } : c; });
    }
    else {
        after = target.schema + '.' + value;
        var key = normalizeCatalogueName(after);
        if (schema.entities.some(function (e) { return !e.unresolved && e.id === after.toUpperCase(); }) ||
            cat && (cat.byName[key] || cat.bySynonym[key] || cat.conflicts[key])) {
            return 'That table name conflicts with an existing object or synonym.';
        }
        replacement.name = after;
    }
    if (!options.rename.confirmed)
        return 'Confirm the proposed name before checking the rename.';
    scope.rename = { before: target.name + (selectedName ? '.' + selectedName : ''), after: after,
        column: selectedName === null ? null : value, replacement: replacement, declaration: declaration };
    return scope;
}
function impactBinding(use) {
    return use.table.name + (use.column ? '.' + use.column : '');
}
/* Compare identities at the same original token. The replacement is the
   same object under a new name. A different source is a retarget, even if
   its column has the same spelling. */
function impactChange(old, next, scope, ambiguous) {
    var before = impactBinding(old);
    if (!next)
        return { verdict: ambiguous ? 'Newly ambiguous' : 'Lost', before: before, after: ambiguous ? 'Multiple sources' : 'No binding' };
    var renamed = old.table === scope.target && next.table === scope.rename.replacement;
    var same = (old.table === next.table || renamed) && old.column === next.column;
    var shape = old.role === 'Wildcard' && scope.column !== null;
    if (shape)
        return { verdict: 'Shape risk', before: scope.rename.before, after: scope.rename.after };
    return { verdict: same ? 'Retained' : 'Retargeted', before: before, after: impactBinding(next) };
}
/* Dialect-specific interpretations must be excluded before the common
   statement binder can interpret them as a T-SQL assignment or identifier. */
function impactDialectIssue(tokens, dialect) {
    var _a, _b;
    if (dialect === 'tsql')
        return;
    if (tokens[0].u === 'SELECT') {
        for (const t of tokens) {
            if (t.u === 'FROM')
                break;
            if (t.v === '=')
                return 'Comparison expressions in projections are outside this dialect profile.';
        }
    }
    if (dialect === 'sqlite' && tokens.some(function (t, i) {
        var _a, _b, _c;
        return t.u[0] === '"' && ((_a = tokens[i - 1]) === null || _a === void 0 ? void 0 : _a.v) !== '.' && ((_b = tokens[i + 1]) === null || _b === void 0 ? void 0 : _b.v) !== '.' && ((_c = tokens[i - 1]) === null || _c === void 0 ? void 0 : _c.u) !== 'AS';
    }))
        return 'Qualify double-quoted SQLite columns to avoid possible string literal interpretation.';
    if (tokens[0].u === 'DELETE' && ((_a = tokens[1]) === null || _a === void 0 ? void 0 : _a.u) !== 'FROM' || tokens[0].u === 'INSERT' && ((_b = tokens[1]) === null || _b === void 0 ? void 0 : _b.u) !== 'INTO') {
        return 'Use an explicit DELETE FROM or INSERT INTO statement for this dialect.';
    }
}
/* Rebind the entire unchanged statement, including uses of the proposed
   name and unqualified references that could gain a second source. */
function impactRebind(statement, scope, proposed, cat) {
    var before = bindImpactStatement(statement, scope.tables, cat);
    var after = bindImpactStatement(statement, proposed, cat);
    var rename = scope.rename;
    if (typeof before === 'string') {
        if (typeof after === 'string' || scope.column !== null || !after.uses.some(function (u) { return u.table === rename.replacement; })) {
            return before;
        }
        // A new table lookup can succeed for the first time. No original
        // dependency can be established from this statement.
        return { uses: after.uses.filter(function (u) { return u.table === rename.replacement; }).map(function (u) {
                return Object.assign(Object.assign({}, u), { change: { verdict: 'Newly bound', before: 'No binding', after: impactBinding(u) } });
            }), gaps: after.gaps };
    }
    var changed = [];
    var gaps = before.gaps.slice();
    var matched = new Map();
    var ambiguous = new Set();
    if (typeof after !== 'string') {
        // A star can appear on several sources at the same offset.
        for (const u of after.uses)
            if (u.role !== 'Wildcard' || u.table === rename.replacement)
                matched.set(u.start, u);
        for (const g of after.gaps)
            if (g.lookup === 'ambiguous')
                ambiguous.add(g.span.start);
        gaps = gaps.filter(function (g) {
            var now = matched.get(g.span.start);
            if (g.lookup !== 'missing' || !now || now.table !== rename.replacement || now.column !== rename.column)
                return true;
            changed.push(Object.assign(Object.assign({}, now), { change: { verdict: 'Newly bound', before: 'No binding', after: impactBinding(now) } }));
            return false;
        });
    }
    for (const old of before.uses) {
        var relevant = old.table === scope.target && (scope.column === null || old.column === scope.column ||
            old.role === 'Wildcard' || old.role === 'Positional insert');
        var next = matched.get(old.start);
        if (relevant || ambiguous.has(old.start) || next && next.table === rename.replacement && old.table !== scope.target && old.role !== 'Wildcard') {
            changed.push(Object.assign(Object.assign({}, old), { change: impactChange(old, next, scope, ambiguous.has(old.start)) }));
        }
        else
            changed.push(old);
    }
    changed.sort(function (a, b) { return a.start - b.start; });
    return { uses: changed, gaps: gaps };
}
//# sourceMappingURL=impact-names.js.map