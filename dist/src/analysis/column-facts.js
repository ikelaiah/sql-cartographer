"use strict";
const COMPARISON_SIZED = /^(N?VARCHAR|N?CHAR|VARBINARY|BINARY)$/;
const COMPARISON_DECIMAL = /^(DECIMAL|NUMERIC)$/;
function comparisonType(word) {
    return COMPARISON_SIZED.test(word) || COMPARISON_DECIMAL.test(word) ||
        /^(SMALLINT|INT|INTEGER|BIGINT|DATE|TIME|TIMESTAMP|REAL|FLOAT|BIT|BOOLEAN|TEXT)$/.test(word);
}
function comparisonColumn(name, item, ordinal, dialect) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0;
    var column = { name: name, ordinal: ordinal, span: impactSpan([item[0]]),
        declaration: impactSpan(item), facts: {}, primary: false };
    var facts = column.facts;
    function fact(key, value, first, end = first + 1) {
        facts[key] = { value: value, span: { start: item[first].pos, end: item[end - 1].end } };
    }
    function unknown(reason) {
        column.issue = reason;
        return column;
    }
    var i = 1, type = (_a = item[i]) === null || _a === void 0 ? void 0 : _a.u;
    var sized = COMPARISON_SIZED.test(type), decimal = COMPARISON_DECIMAL.test(type);
    if (!comparisonType(type))
        return unknown('Unsupported type or column expression');
    fact('Type', type, i++);
    if (((_b = item[i]) === null || _b === void 0 ? void 0 : _b.v) === '(') {
        var size = (_c = item[i + 1]) === null || _c === void 0 ? void 0 : _c.u;
        if (sized && ((_d = item[i + 2]) === null || _d === void 0 ? void 0 : _d.v) === ')' && (/^[1-9]\d*$/.test(size) ||
            size === 'MAX' && dialect === 'tsql' && /^(N?VARCHAR|VARBINARY)$/.test(type))) {
            fact('Length', size, i + 1);
            i += 3;
        }
        else if (decimal && /^[1-9]\d*$/.test(size) && ((_e = item[i + 2]) === null || _e === void 0 ? void 0 : _e.v) === ')') {
            fact('Precision', size, i + 1);
            i += 3;
        }
        else if (decimal && /^[1-9]\d*$/.test(size) && ((_f = item[i + 2]) === null || _f === void 0 ? void 0 : _f.v) === ',' &&
            /^\d+$/.test((_g = item[i + 3]) === null || _g === void 0 ? void 0 : _g.v) && ((_h = item[i + 4]) === null || _h === void 0 ? void 0 : _h.v) === ')') {
            fact('Precision', size, i + 1);
            fact('Scale', item[i + 3].v, i + 3);
            i += 5;
        }
        else
            return unknown('Unsupported type dimensions');
    }
    while (i < item.length) {
        var start = i, word = item[i++].u;
        if ((word === 'NULL' || word === 'NOT' && ((_j = item[i]) === null || _j === void 0 ? void 0 : _j.u) === 'NULL') && !facts.Nullability) {
            if (word === 'NOT')
                i++;
            fact('Nullability', word === 'NULL' ? 'NULL' : 'NOT NULL', start, i);
        }
        else if (word === 'PRIMARY' && ((_k = item[i]) === null || _k === void 0 ? void 0 : _k.u) === 'KEY' && !column.primary) {
            column.primary = true;
            i++;
        }
        else if (word === 'DEFAULT' && !facts.Default) {
            var sign = ((_l = item[i]) === null || _l === void 0 ? void 0 : _l.v) === '-' || ((_m = item[i]) === null || _m === void 0 ? void 0 : _m.v) === '+';
            if (sign)
                i++;
            var literal = item[i];
            if (!literal || !(literal.type === 'num' || !sign && (literal.type === 'str' || literal.u === 'NULL'))) {
                return unknown('Default expression requires review');
            }
            var value = (sign ? item[i - 1].v : '') + (literal.u === 'NULL' ? 'NULL' : literal.v);
            i++;
            if (i < item.length && !/^(NOT|NULL|PRIMARY|GENERATED|IDENTITY)$/.test(item[i].u)) {
                return unknown('Default expression requires review');
            }
            fact('Default', value, start, i);
        }
        else if (word === 'IDENTITY' && dialect === 'tsql' && !facts.Identity) {
            if (((_o = item[i]) === null || _o === void 0 ? void 0 : _o.v) === '(') {
                if (((_p = item[i + 1]) === null || _p === void 0 ? void 0 : _p.type) !== 'num' || ((_q = item[i + 2]) === null || _q === void 0 ? void 0 : _q.v) !== ',' || ((_r = item[i + 3]) === null || _r === void 0 ? void 0 : _r.type) !== 'num' || ((_s = item[i + 4]) === null || _s === void 0 ? void 0 : _s.v) !== ')') {
                    return unknown('Unsupported identity options');
                }
                i += 5;
            }
            fact('Identity', 'IDENTITY', start, i);
        }
        else if (word === 'GENERATED' && !facts.Generated && !facts.Identity) {
            if (((_t = item[i]) === null || _t === void 0 ? void 0 : _t.u) === 'ALWAYS')
                i++;
            else if (((_u = item[i]) === null || _u === void 0 ? void 0 : _u.u) === 'BY' && ((_v = item[i + 1]) === null || _v === void 0 ? void 0 : _v.u) === 'DEFAULT')
                i += 2;
            else
                return unknown('Unknown generation mode');
            if (((_w = item[i++]) === null || _w === void 0 ? void 0 : _w.u) !== 'AS')
                return unknown('Incomplete generated clause');
            if (((_x = item[i]) === null || _x === void 0 ? void 0 : _x.u) === 'IDENTITY' && (dialect === 'postgres' || dialect === 'db2')) {
                i++;
                fact('Identity', item[start + 1].u === 'ALWAYS' ? 'GENERATED ALWAYS' : 'GENERATED BY DEFAULT', start, i);
            }
            else if (((_y = item[i]) === null || _y === void 0 ? void 0 : _y.v) === '(' && item[start + 1].u === 'ALWAYS' && dialect !== 'tsql') {
                var depth = 1;
                i++;
                while (i < item.length && depth) {
                    if (item[i].v === '(')
                        depth++;
                    if (item[i++].v === ')')
                        depth--;
                }
                var storage = (_z = item[i]) === null || _z === void 0 ? void 0 : _z.u;
                if (storage === 'STORED' || storage === 'VIRTUAL')
                    i++;
                fact('Generated', 'GENERATED ALWAYS' + (storage === 'STORED' || storage === 'VIRTUAL' ? ' ' + storage : ''), start, i);
            }
            else
                return unknown('Unsupported generated clause');
        }
        else
            return unknown('Unsupported column clause');
    }
    if (column.primary && ((_0 = facts.Nullability) === null || _0 === void 0 ? void 0 : _0.value) === 'NULL')
        return unknown('Check explicit NULL on a primary key');
    return column;
}
/* Ordinals are evidence, never identity. Only compare rank in the shared
   subsequence so an added or removed predecessor cannot cause a reorder. */
function comparisonRanks(table, other) {
    var _a;
    var ranks = new Map();
    for (const [id, c] of table.columns) {
        if (((_a = other.columns.get(id)) === null || _a === void 0 ? void 0 : _a.name) === c.name)
            ranks.set(id, ranks.size + 1);
    }
    return ranks;
}
function attributeChanges(a, b, oldRank, newRank) {
    var changes = [];
    var keys = ['Type', 'Length', 'Precision', 'Scale', 'Nullability', 'Default', 'Identity', 'Generated'];
    for (const key of keys) {
        var old = a.facts[key], next = b.facts[key];
        // An opaque clause can hide later attributes. Compare positive evidence
        // only on that side, without assuming omitted values or server defaults.
        if (!old && a.issue || !next && b.issue)
            continue;
        if ((old === null || old === void 0 ? void 0 : old.value) !== (next === null || next === void 0 ? void 0 : next.value))
            changes.push({ attribute: key, before: old, after: next });
    }
    if (oldRank !== newRank) {
        changes.push({ attribute: 'Order', before: { span: a.span, value: 'Rank ' + oldRank }, after: { span: b.span, value: 'Rank ' + newRank } });
    }
    return changes;
}
//# sourceMappingURL=column-facts.js.map