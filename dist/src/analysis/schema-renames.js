"use strict";
/* Both endpoints must be established differences before applying any
   mapping. In particular a retained name cannot be vacated by a swap. */
function validateRenames(before, after, decisions) {
    var _a, _b;
    var tables = new Map(), columns = new Map();
    var used = new Set();
    for (const d of decisions) {
        if (d.column !== undefined)
            continue;
        var a = before.tables.get(d.from.toUpperCase()), b = after.tables.get(d.to.toUpperCase());
        if (d.replacement !== undefined || !a || !b || a.issue || b.issue || a.name !== d.from || b.name !== d.to ||
            a.schema !== b.schema || !before.completeSchemas.has(a.schema) || !after.completeSchemas.has(b.schema) ||
            before.tables.has(d.to.toUpperCase()) || after.tables.has(d.from.toUpperCase()) ||
            tables.has(d.from) || used.has(d.to))
            return 'Choose two unmatched tables in the same complete schema.';
        tables.set(d.from, d.to);
        used.add(d.to);
    }
    for (const d of decisions) {
        if (d.column === undefined)
            continue;
        var old = before.tables.get(d.from.toUpperCase()), next = after.tables.get(d.to.toUpperCase());
        if (!old || !next || old.issue || next.issue || old.name !== d.from || next.name !== d.to ||
            (tables.get(d.from) || d.from) !== d.to || !before.complete || !after.complete || !d.replacement) {
            return 'Confirm the table pair and both column lists first.';
        }
        var source = d.column.toUpperCase(), target = d.replacement.toUpperCase();
        var names = columns.get(d.from) || new Map();
        var endpoint = JSON.stringify([d.to, d.replacement]);
        if (((_a = old.columns.get(source)) === null || _a === void 0 ? void 0 : _a.name) !== d.column || ((_b = next.columns.get(target)) === null || _b === void 0 ? void 0 : _b.name) !== d.replacement ||
            old.columns.has(target) || next.columns.has(source) || names.has(d.column) || used.has(endpoint)) {
            return 'Choose unmatched columns that are not already paired.';
        }
        names.set(d.column, d.replacement);
        columns.set(d.from, names);
        used.add(endpoint);
    }
    return { tables: tables, columns: columns };
}
/* Reindex without changing the declarations, spans or insertion order. */
function renameLookup(items, names) {
    if (!(names === null || names === void 0 ? void 0 : names.size))
        return items;
    var result = new Map();
    for (const item of items.values())
        result.set((names.get(item.name) || item.name).toUpperCase(), item);
    return result;
}
/* Apply the same correspondence to local keys and incoming references.
   Restore original Before evidence after matching the projected definitions. */
function mappedKeyDifferences(a, b, map, left, right) {
    if (!map.tables.size && !map.columns.size)
        return compareDeclaredKeys(a.keys, b.keys, left, right);
    var originals = new Map();
    var local = map.columns.get(a.name);
    var aligned = a.keys.map(function (k) {
        var _a;
        var remote = k.target ? map.columns.get(k.target) : undefined;
        var projected = Object.assign(Object.assign({}, k), { columns: k.columns.map(c => (local === null || local === void 0 ? void 0 : local.get(c)) || c), target: k.target ? map.tables.get(k.target) || k.target : undefined, remote: (_a = k.remote) === null || _a === void 0 ? void 0 : _a.map(c => (remote === null || remote === void 0 ? void 0 : remote.get(c)) || c) });
        originals.set(projected, k);
        return projected;
    });
    var rows = compareDeclaredKeys(aligned, b.keys, left, right);
    for (const row of rows)
        row.before = row.before.map(k => originals.get(k));
    return rows;
}
/* Share target lists by scope. Only the currently selected source needs
   candidate explanations, even when a large snapshot has many peers. */
function renameSources(groups) {
    var sources = [], bySchema = new Map();
    for (const g of groups) {
        if (g.membership !== 'Table added' || !g.after)
            continue;
        var peers = bySchema.get(g.after.schema) || [];
        peers.push({ table: g.after });
        bySchema.set(g.after.schema, peers);
    }
    for (const g of groups) {
        if (g.issue || !g.before)
            continue;
        if (g.membership === 'Table removed') {
            var added = bySchema.get(g.before.schema);
            if (added)
                sources.push({ table: g.before, targets: added });
        }
        else if (g.after) {
            var targets = [];
            for (const d of g.differences)
                if (d.verdict === 'Added')
                    targets.push({ table: g.after, column: d.after });
            if (!targets.length)
                continue;
            for (const d of g.differences) {
                if (d.verdict === 'Removed')
                    sources.push({ table: g.before, column: d.before, targets: targets });
            }
        }
    }
    return sources;
}
function renameReasons(a, b) {
    var _a, _b, _c;
    var reasons = [];
    if (!a.column && !b.column) {
        var shared = 0;
        for (const [id, c] of a.table.columns) {
            if (((_a = b.table.columns.get(id)) === null || _a === void 0 ? void 0 : _a.name) === c.name)
                shared++;
        }
        if (shared)
            reasons.push(shared + ' shared column ' + (shared === 1 ? 'name' : 'names'));
        if (shared && a.table.columns.size === b.table.columns.size)
            reasons.push('Same column count');
    }
    else if (a.column && b.column) {
        var type = (_b = a.column.facts.Type) === null || _b === void 0 ? void 0 : _b.value;
        if (type && type === ((_c = b.column.facts.Type) === null || _c === void 0 ? void 0 : _c.value))
            reasons.push('Both ' + type);
        var roles = new Set(a.table.keys.filter(k => !k.issue && k.columns.includes(a.column.name)).map(k => k.kind));
        for (const role of roles) {
            if (b.table.keys.some(k => !k.issue && k.kind === role && k.columns.includes(b.column.name)))
                reasons.push('Both in ' + role.toLowerCase());
        }
        if (reasons.length && Math.abs(a.column.ordinal - b.column.ordinal) <= 1) {
            reasons.push(a.column.ordinal === b.column.ordinal ? 'Same position' : 'Adjacent positions');
        }
    }
    return reasons;
}
//# sourceMappingURL=schema-renames.js.map