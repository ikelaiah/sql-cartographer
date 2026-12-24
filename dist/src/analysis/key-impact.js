"use strict";
function keyInvestigation(review, item) {
    const { group, key } = item;
    if (review.before.dialect !== 'tsql')
        return 'Key impact is available for T-SQL only.';
    if (!review.before.keysComplete || !review.after.keysComplete) {
        return 'Confirm both key and index lists before checking key guarantees.';
    }
    if (!key || !group.before || !group.after || group.renamed || group.differences.length || group.keyDifferences.length !== 1 ||
        key.before.length > 1 || key.after.length > 1 || !['Removed', 'Added', 'Modified'].includes(key.verdict)) {
        return 'Isolate one verified key change on a matched table. Repeated or ambiguous declarations need review.';
    }
    const previous = key.before[0], next = key.after[0];
    if ((previous || next).kind === 'Index' && !(previous === null || previous === void 0 ? void 0 : previous.unique) && !(next === null || next === void 0 ? void 0 : next.unique)) {
        return 'A non-unique index does not declare a uniqueness guarantee.';
    }
    const owner = group.before.name;
    const changed = new Set(review.groups.filter(g => g !== group && (g.issue || g.renamed || g.membership ||
        g.differences.length || g.keyDifferences.length)).map(g => { var _a; return ((_a = g.before) === null || _a === void 0 ? void 0 : _a.name) || g.name; }));
    for (const side of [review.before, review.after]) {
        const table = side.tables.get(owner.toUpperCase());
        if (table.keys.some(k => k.issue))
            return 'Resolve unverified declarations on this table first.';
        for (const k of [previous, next]) {
            if (!k)
                continue;
            if (k.issue || k.columns.some(c => { var _a; return ((_a = table.columns.get(c.toUpperCase())) === null || _a === void 0 ? void 0 : _a.name) !== c; })) {
                return 'Check the exact key columns on both sides.';
            }
            if (k.target) {
                const target = side.tables.get(k.target.toUpperCase());
                if (!target || target.name !== k.target || target.issue || changed.has(k.target) || !k.remote ||
                    !k.remote.every(c => { var _a; return ((_a = target.columns.get(c.toUpperCase())) === null || _a === void 0 ? void 0 : _a.name) === c; })) {
                    return 'Resolve the exact referenced columns and isolate changes to the target table.';
                }
            }
        }
    }
    return { owner, before: review.before, after: review.after, previous, next, changed };
}
function exactForeignKey(table, target, pairs) {
    return table.keys.find(k => !k.issue && k.target === target && k.remote && k.columns.length === pairs.size &&
        k.columns.every((c, i) => pairs.get(c) === k.remote[i]));
}
function declaredPairs(k) {
    return new Map(k.columns.map((c, i) => [c, k.remote[i]]));
}
function guaranteeState(before, after) {
    return before ? (after ? 'preserved' : 'lost') : after ? 'gained' : 'unproven';
}
function keyEvidence(k) {
    var _a;
    if (!k)
        return;
    return { kind: k.kind, name: assessmentName(k.name), span: k.span, columns: k.columns.map(assessmentName),
        unique: k.unique, target: assessmentName(k.target), remote: (_a = k.remote) === null || _a === void 0 ? void 0 : _a.map(assessmentName), implicit: k.implicit,
        onDelete: k.onDelete, onUpdate: k.onUpdate };
}
function keyDescriptionLines(change) {
    const { previous, next, owner } = change;
    const left = change.before.tables.get(owner.toUpperCase()), right = change.after.tables.get(owner.toUpperCase());
    const key = (previous === null || previous === void 0 ? void 0 : previous.kind) === 'Index' && !previous.unique ? next : previous || next;
    const foreign = key.kind === 'Foreign key';
    function support(table) {
        return foreign ? exactForeignKey(table, key.target, declaredPairs(key)) : coveringUniqueKey(table, new Set(key.columns));
    }
    const before = support(left), after = support(right);
    const state = guaranteeState(before, after);
    const lines = [];
    for (const [side, k] of [['Before', previous], ['After', next]]) {
        if (!k) {
            lines.push(side + ' · No matching declaration in the confirmed list.');
            continue;
        }
        const tuple = k.columns.map((c, i) => assessmentName(c) + (k.remote ? ' → ' + assessmentName(k.remote[i]) : '')).join(', ');
        lines.push(side + ' · ' + (k.kind === 'Index' && k.unique ? 'Unique index' : k.kind) + (k.name ? ' ' + assessmentName(k.name) : '') +
            (k.target ? ' to ' + assessmentName(k.target) + (k.implicit ? ' (implicit primary key)' : '') : '') + ' · ' + tuple);
        if (foreign)
            lines.push('ON DELETE ' + (k.onDelete || 'unspecified') + ' · ON UPDATE ' + (k.onUpdate || 'unspecified'));
    }
    if (foreign) {
        lines.push('Exact relationship evidence ' + state + '. Actions describe declarations only. No cascade is predicted.');
        if (key.columns.some(c => { var _a, _b; return ((_b = (_a = left.columns.get(c.toUpperCase())) === null || _a === void 0 ? void 0 : _a.facts.Nullability) === null || _b === void 0 ? void 0 : _b.value) !== 'NOT NULL'; })) {
            lines.push('A nullable or unspecified component prevents a required-match conclusion.');
        }
    }
    else {
        lines.push('Uniqueness evidence ' + state + ' for ' + (previous === key ? 'the original' : 'the new') + ' tuple.' +
            (state === 'preserved' && after ? ' Supported by ' + after.kind + (after.name ? ' ' + assessmentName(after.name) : '') + '.' : ''));
        if (key.columns.some(c => { var _a, _b; return ((_b = (_a = left.columns.get(c.toUpperCase())) === null || _a === void 0 ? void 0 : _a.facts.Nullability) === null || _b === void 0 ? void 0 : _b.value) !== 'NOT NULL'; })) {
            lines.push('Check nullability separately. This join check requires explicit NOT NULL.');
        }
    }
    if (previous && next && state === 'lost') {
        lines.push('Check the replacement tuple separately against its own columns.');
    }
    return { attribute: 'Key', lines, state, before: keyEvidence(previous), after: keyEvidence(next),
        support: { before: keyEvidence(before), after: keyEvidence(after) },
        warning: 'No rows were inspected. This does not establish duplicates or missing matches.' };
}
function keyAssessment(selected, result) {
    if (!selected.key)
        return;
    return Object.assign(Object.assign(Object.assign({}, assessmentScope(selected, result)), keyDescriptionLines(selected.key)), { scope: 'Selected key only · Both key lists confirmed · Before with unchanged consumers' });
}
// Only report declarations touching this guarantee. Use the original
// tuple order, including both roles of a self-reference in one finding.
function keyRelationships(change, result) {
    const { owner, previous, next } = change;
    const foreign = (previous || next).kind === 'Foreign key';
    for (const table of change.before.tables.values()) {
        for (const fk of table.keys) {
            if (fk.kind !== 'Foreign key')
                continue;
            const local = table.name === owner, remote = fk.target === owner;
            if (foreign ? fk !== previous : !local && !remote)
                continue;
            if (fk.issue || !fk.remote || !fk.target || table.issue) {
                result.gaps.push({ sourceId: IMPACT_DDL_ID, span: fk.span, reason: 'Unresolved foreign key endpoint.' });
                continue;
            }
            const touches = (tuple) => [previous, next].some(k => k && k.columns.every(c => tuple.includes(c)));
            const from = local && (foreign || touches(fk.columns)), to = remote && (foreign || touches(fk.remote));
            if (!from && !to)
                continue;
            const pairs = fk.columns.map((c, i) => ({ local: table.name + '.' + c, referenced: fk.target + '.' + fk.remote[i] }));
            const references = [];
            if (from)
                references.push(Object.assign(Object.assign({}, fk.span), { role: 'Local FK' }));
            if (to)
                references.push(Object.assign(Object.assign({}, fk.span), { role: 'Referenced FK' }));
            const name = fk.name || table.name + ' foreign key';
            const after = change.after.tables.get(table.name.toUpperCase());
            const unresolved = !foreign && (!after || change.changed.has(table.name) || !exactForeignKey(after, fk.target, declaredPairs(fk)));
            if (unresolved)
                result.gaps.push({ sourceId: IMPACT_DDL_ID, span: fk.span,
                    reason: 'Foreign key support in After is unresolved. Review this relationship separately.' });
            result.findings.push({ sourceId: IMPACT_DDL_ID, statement: fk.span, references, effect: 'use', keyPairs: pairs, name,
                constraint: name + ' · ' + pairs.map(p => p.local + ' → ' + p.referenced).join(', ') });
        }
    }
}
// Recheck one written equality join. The opposite side's uniqueness caps
// matches per row, whereas a referencing FK establishes existence in only
// one direction. Neither conclusion needs a query plan or a synthetic edit.
function keyJoinEvidence(change, schema, sql, start) {
    var _a, _b, _c, _d, _e;
    const query = readJoinSelect(sql, 'tsql');
    if ('message' in query || query.filter || query.group || query.sibling)
        return;
    const { parent, child, equalities } = query;
    if (parent.name === child.name || parent.alias.toUpperCase() === child.alias.toUpperCase())
        return;
    const owner = parent.name === change.owner ? parent : child.name === change.owner ? child : undefined;
    if (!owner)
        return;
    const other = owner === parent ? child : parent;
    if (change.changed.has(other.name))
        return;
    const pairs = new Map(), reverse = new Map();
    for (const { a, b } of equalities) {
        const [local, remote] = a.qualifier === owner.alias ? [a, b] : [b, a];
        if (local.qualifier !== owner.alias || remote.qualifier !== other.alias || pairs.has(local.name) || reverse.has(remote.name))
            return;
        pairs.set(local.name, remote.name);
        reverse.set(remote.name, local.name);
    }
    const foreign = (change.previous || change.next).kind === 'Foreign key';
    if (![change.previous, change.next].some(k => k && k.columns.every((c, i) => foreign ?
        k.target === other.name && k.columns.length === pairs.size && pairs.get(c) === k.remote[i] : pairs.has(c))))
        return;
    for (const [source, columns] of [[owner, pairs], [other, reverse]]) {
        const table = change.before.tables.get(source.name.toUpperCase());
        const entity = schema.entities.find(e => e.span.start === (table === null || table === void 0 ? void 0 : table.span.start) && e.kind === 'table' && !e.unresolved);
        if (!table || table.name !== source.name || table.issue || !entity || table.keys.some(k => k.issue))
            return;
        for (const name of columns.keys())
            if (!declaredJoinInteger({ table, entity }, name))
                return;
        for (const ref of query.projections) {
            if (ref.qualifier !== owner.alias && ref.qualifier !== other.alias)
                return;
            if (ref.qualifier === source.alias && ((_a = table.columns.get(ref.name.toUpperCase())) === null || _a === void 0 ? void 0 : _a.name) !== ref.name)
                return;
        }
    }
    // The upper bound can be on the child while the FK points to the
    // parent. Keep a fixed direction across snapshots, even if both exist.
    const localFK = foreign || [change.before, change.after].some(side => exactForeignKey(side.tables.get(change.owner.toUpperCase()), other.name, pairs));
    function proof(snapshot) {
        const source = snapshot.tables.get((localFK ? change.owner : other.name).toUpperCase());
        const target = snapshot.tables.get((foreign ? other.name : change.owner).toUpperCase());
        const unique = coveringUniqueKey(target, new Set((foreign ? reverse : pairs).keys()));
        const fk = exactForeignKey(source, localFK ? other.name : change.owner, localFK ? pairs : reverse);
        return { unique, fk };
    }
    const a = proof(change.before), b = proof(change.after);
    return { boundOn: assessmentName(foreign ? other.name : change.owner), requiredOn: assessmentName(localFK ? other.name : change.owner),
        bound: guaranteeState(a.unique, b.unique), relationship: guaranteeState(a.fk, b.fk),
        before: { unique: (_b = a.unique) === null || _b === void 0 ? void 0 : _b.span, foreign: (_c = a.fk) === null || _c === void 0 ? void 0 : _c.span }, after: { unique: (_d = b.unique) === null || _d === void 0 ? void 0 : _d.span, foreign: (_e = b.fk) === null || _e === void 0 ? void 0 : _e.span },
        equalities: equalities.map(({ on }) => ({ start: start + on.start, end: start + on.end })) };
}
function keyReason(f) {
    if (f.constraint)
        return 'Declared Before pairs. Check key support and actions separately. No cascade is assumed.';
    if (f.distance !== 1)
        return 'Depends on a table consumer. No join guarantee is inferred downstream.';
    if (!f.joinKey)
        return 'Table reference only. No exact eligible join proof for this change.';
    const { bound, relationship, boundOn, requiredOn } = f.joinKey;
    return 'At most one match in ' + boundOn + ' · ' + bound + '. Required match in ' + requiredOn + ' via foreign key · ' +
        relationship + '. No row counts are predicted.';
}
//# sourceMappingURL=key-impact.js.map