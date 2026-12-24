"use strict";
function runPastedJoinFixtures(record) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w;
    const ddl = 'CREATE TABLE dbo.Student (StudentId INT NOT NULL PRIMARY KEY, Fee INT NOT NULL);' +
        'CREATE TABLE dbo.Guardian (GuardianId INT NOT NULL PRIMARY KEY, StudentId INT NOT NULL, ActiveFlag INT NOT NULL, ' +
        'FOREIGN KEY (StudentId) REFERENCES dbo.Student(StudentId));';
    const base = 'SELECT s.StudentId, s.Fee, g.GuardianId FROM dbo.Student AS s INNER JOIN dbo.Guardian AS g ON g.StudentId = s.StudentId';
    const left = base.replace('INNER', 'LEFT');
    function check(sql, text = ddl, intent = 'exactly') {
        return reviewPastedJoin(parseSchema(text), sql, intent);
    }
    function blocked(name, sql, text = ddl) {
        var r = check(sql, text);
        record('Pasted join stops at ' + name, !!r.message && !r.findings.length && !r.joinType, r);
    }
    blocked('wrong child column', base.replace('g.StudentId =', 'g.GuardianId ='));
    blocked('wrong parent column', base.replace('= s.StudentId', '= s.Fee'));
    blocked('name-only relationship', base, ddl.replace('REFERENCES dbo.', 'REFERENCES '));
    blocked('same-name table in another schema', base.replace('dbo.Student', 'archive.Student'), ddl + 'CREATE TABLE archive.Student (StudentId INT NOT NULL PRIMARY KEY, Fee INT NOT NULL);');
    blocked('case mismatch', base.replace('dbo.Student', 'dbo.student'));
    blocked('case collision', base, ddl + 'CREATE TABLE dbo.student (StudentId INT NOT NULL PRIMARY KEY);');
    blocked('unprojected key', base.replace('s.StudentId, ', ''));
    blocked('unbound projection', base.replace('s.Fee', 's.Missing'));
    blocked('conflicting aliases', base.replace('AS g', 'AS S'));
    blocked('nullable join column', base, ddl.replace('StudentId INT NOT NULL,', 'StudentId INT,'));
    blocked('composite key', base, ddl.replace('StudentId INT NOT NULL PRIMARY KEY, Fee INT NOT NULL', 'StudentId INT NOT NULL, Fee INT NOT NULL, PRIMARY KEY(StudentId, Fee)'));
    blocked('invalid projection', base.replace('s.Fee', '*'));
    blocked('unterminated identifier', base + ' [bad');
    blocked('missing operand', left.slice(0, -11));
    blocked('extra statement', left + '; DELETE FROM dbo.Student;');
    blocked('batch', base + '\nGO');
    blocked('distinct', base.replace('SELECT', 'SELECT DISTINCT'));
    blocked('row cap', base.replace('SELECT', 'SELECT TOP 2'));
    blocked('aggregate', base.replace('s.Fee', 'COUNT(*)'));
    for (const tail of ['WHERE g.ActiveFlag = 1 OR 1=1', 'AND g.ActiveFlag = 1 WHERE g.StudentId=1',
        'WHERE g.ActiveFlag=1 AND g.StudentId=1', 'AND g.ActiveFlag=1 AND g.StudentId=1', 'WHERE s.Fee=5000',
        'WHERE g.Unknown=1', 'WHERE x.StudentId=1', 'WHERE g.activeflag=1', 'WHERE (g.ActiveFlag=1)',
        'WHERE NOT g.ActiveFlag=0', 'WHERE ISNULL(g.ActiveFlag,0)=1', 'WHERE g.ActiveFlag=NULL',
        'WHERE g.ActiveFlag IS', 'WHERE g.ActiveFlag IS NOT TRUE', 'WHERE g.ActiveFlag=g.StudentId',
        ...['1.5', "'1'", '1e2', '@flag', '1+1', '2147483648', '-2147483649', ''].map(v => 'WHERE g.ActiveFlag=' + v),
        'OR 1=1', 'GROUP BY s.StudentId', 'ORDER BY s.Fee',
        'UNION SELECT 1', 'JOIN dbo.Student t ON t.StudentId = g.StudentId', '; SELECT 1', '/* unfinished']) {
        blocked(tail, left + ' ' + tail);
    }
    const hidden = '-- 😀 JOIN in comment\r\n' + left + ' /* WHERE */ WHERE g.ActiveFlag=1';
    const where = check(hidden);
    record('WHERE links to the full written condition and declaration', where.evidence.some(e => e.source === 'SQL' && hidden.slice(e.span.start, e.span.end) === 'WHERE g.ActiveFlag=1' && e.span.start === hidden.lastIndexOf('WHERE')) &&
        where.evidence.some(e => e.source === 'DDL' && ddl.slice(e.span.start, e.span.end) === 'ActiveFlag INT NOT NULL'), where);
    const extra = hidden + ' OR 1=1', stop = check(extra);
    record('Unsupported OR links to the real token', stop.state === 'unsupported' && stop.evidence.some(e => e.source === 'SQL' && extra.slice(e.span.start, e.span.end) === 'OR'), stop);
    const nullable = ddl.replace('ActiveFlag INT NOT NULL', 'ActiveFlag INT NULL');
    blocked('nullable integer comparison', hidden, nullable);
    blocked('unknown nullability', left + ' WHERE g.ActiveFlag IS NULL', ddl.replace('ActiveFlag INT NOT NULL', 'ActiveFlag INT'));
    blocked('text comparison', hidden, ddl.replace('ActiveFlag INT', 'ActiveFlag VARCHAR(10)'));
    blocked('missing key equality', left.replace('g.StudentId = s.StudentId', 'g.ActiveFlag=1'));
    blocked('key equality in WHERE', left.replace('g.StudentId = s.StudentId', 'g.ActiveFlag=1 WHERE g.StudentId=s.StudentId'));
    for (const outer of [false, true])
        for (const on of [false, true])
            for (const intent of ['exactly', 'at-most']) {
                const sql = (outer ? left : base) + (on ? ' AND ' : ' WHERE ');
                const label = [outer, on, intent].join('/');
                for (const test of ['g.ActiveFlag = 1', 'g.GuardianId IS NOT NULL', 'g.ActiveFlag IS NOT NULL', 'g.ActiveFlag IS NULL']) {
                    const r = check(sql + test, test.includes('IS') ? nullable : ddl, intent);
                    const [inclusion, repetition] = r.findings;
                    record('Filter ' + test + ' ' + label, (inclusion === null || inclusion === void 0 ? void 0 : inclusion.state) === (outer && on ? 'proven' : 'possible') &&
                        inclusion.warning === (intent === 'exactly' && !(outer && on)) && (repetition === null || repetition === void 0 ? void 0 : repetition.state) === 'possible' && repetition.warning, r);
                }
                const absent = check(sql + 'g.GuardianId IS NULL', ddl, intent);
                const [inclusion, repetition] = absent.findings;
                record('Non-null child key IS NULL ' + label, (inclusion === null || inclusion === void 0 ? void 0 : inclusion.state) === (outer && !on ? 'possible' : 'proven') &&
                    inclusion.warning === (intent === 'exactly' && !(outer && on)) && (repetition === null || repetition === void 0 ? void 0 : repetition.state) === 'proven' && !repetition.warning &&
                    inclusion.reason.includes(outer ? (on ? 'one row' : 'only unmatched') : 'empty'), absent);
            }
    const nullTest = check(left + ' WHERE g.ActiveFlag IS NULL', nullable);
    record('Nullable IS NULL can keep real matches', !!((_a = nullTest.findings[0]) === null || _a === void 0 ? void 0 : _a.reason.includes('and real matches')), nullTest);
    const first = left.replace('ON ', 'ON [g].[ActiveFlag] = +1 AND ');
    const reordered = check(first);
    record('Filter can precede FK equality', ((_b = reordered.findings[0]) === null || _b === void 0 ? void 0 : _b.state) === 'proven' &&
        reordered.evidence.some(e => first.slice(e.span.start, e.span.end) === 'ON [g].[ActiveFlag] = +1'), reordered);
    for (const op of ['=', '<>', '!=', '<', '>', '<=', '>=']) {
        const r = check(left + ' WHERE g.ActiveFlag ' + op + ' -1;');
        record('Signed integer ' + op, r.findings.length === 2 && r.findings.every(f => f.warning), r);
    }
    const uniqueFlag = ddl.replace('FOREIGN KEY', 'UNIQUE(StudentId, ActiveFlag), FOREIGN KEY');
    record('Equality fixes a child key or completes a unique pair', ((_c = check(left + ' WHERE g.GuardianId=7').findings[1]) === null || _c === void 0 ? void 0 : _c.state) === 'proven' &&
        ((_d = check(hidden, uniqueFlag).findings[1]) === null || _d === void 0 ? void 0 : _d.state) === 'proven' &&
        ((_e = check(hidden.replace('=1', '<>1'), uniqueFlag).findings[1]) === null || _e === void 0 ? void 0 : _e.state) === 'possible');
    record('Impossible comparison pads only with LEFT ON', check(left + ' AND g.ActiveFlag > 2147483647').findings.filter(f => f.state === 'proven' && !f.warning).length === 2 &&
        ((_f = check(left + ' WHERE g.ActiveFlag < -2147483648').findings[0]) === null || _f === void 0 ? void 0 : _f.title) === 'No result rows');
    record('Singleton ranges fix keys but broad ranges do not', ((_g = check(left + ' WHERE g.GuardianId > 2147483646').findings[1]) === null || _g === void 0 ? void 0 : _g.state) === 'proven' &&
        ((_h = check(left + ' WHERE g.GuardianId < -2147483647').findings[1]) === null || _h === void 0 ? void 0 : _h.state) === 'proven' &&
        ((_j = check(left + ' WHERE g.GuardianId >= -2147483648').findings[1]) === null || _j === void 0 ? void 0 : _j.state) === 'possible');
    const uniqueNull = check(left + ' WHERE g.ActiveFlag IS NULL', nullable.replace('FOREIGN KEY', 'UNIQUE(StudentId, ActiveFlag), FOREIGN KEY'));
    record('T-SQL unique pair limits NULL combinations without implying absence', ((_k = uniqueNull.findings[0]) === null || _k === void 0 ? void 0 : _k.reason.includes('and real matches')) && ((_l = uniqueNull.findings[1]) === null || _l === void 0 ? void 0 : _l.state) === 'proven', uniqueNull);
    record('Filtered index cannot prove one qualifying match', ((_m = check(hidden, ddl + 'CREATE UNIQUE INDEX ix ON dbo.Guardian(StudentId) WHERE ActiveFlag=1;').findings[1]) === null || _m === void 0 ? void 0 : _m.state) === 'unsupported');
    const counts = 'COUNT(*) AS JoinedRows, COUNT(g.GuardianId) Guardians';
    const grouped = left.replace('s.Fee, g.GuardianId', counts) + ' GROUP BY s.StudentId';
    for (const invalid of ['COUNT(DISTINCT g.GuardianId)', 'COUNT(1)', 'COUNT()', 'COUNT(g.*)', 'COUNT(GuardianId)',
        'COUNT(g.GuardianId + 1)', 'COUNT(g.GuardianId, g.StudentId)', 'COUNT(s.StudentId)', 'COUNT(x.GuardianId)',
        'COUNT(g.guardianid)', 'COUNT(g.Missing)', 'COUNT(*) OVER (PARTITION BY s.StudentId)', 'SUM(g.GuardianId)',
        'COUNT(*) AS', 'COUNT(*), COUNT(*)', 'COUNT(g.StudentId), COUNT(g.GuardianId)', 's.Fee, COUNT(*)',
        'g.GuardianId, COUNT(*)', 'COUNT(*) + 1']) {
        blocked(invalid, grouped.replace(counts, invalid));
    }
    for (const tail of ['', 'GROUP BY', 'GROUP BY StudentId', 'GROUP BY s.Fee', 'GROUP BY g.StudentId', 'GROUP BY s.StudentId + 1',
        'GROUP BY s.StudentId, g.GuardianId', 'GROUP BY s.StudentId HAVING COUNT(*) > 1', 'GROUP BY s.StudentId; SELECT 1']) {
        blocked('grouping ' + tail, grouped.replace('GROUP BY s.StudentId', tail));
    }
    blocked('unprojected grouping key', grouped.replace('s.StudentId, ', ''));
    const countField = grouped.replace('g.GuardianId', 'g.ActiveFlag');
    blocked('unknown count nullability', countField, ddl.replace('ActiveFlag INT NOT NULL', 'ActiveFlag INT'));
    blocked('T-SQL text count', countField, ddl.replace('ActiveFlag INT', 'ActiveFlag TEXT'));
    const saved = check(grouped, ddl, '');
    record('Grouped review still requires an explicit expectation', !saved.findings.length && saved.key === 'dbo.Student.StudentId', saved);
    const review = check(grouped);
    record('LEFT groups cap output rows independently of input rows', review.findings.length === 4 &&
        review.findings.every(f => !f.warning && f.state === 'proven') && review.findings[1].reason.includes('Several') &&
        review.findings[2].title.includes('JoinedRows') && review.findings[2].reason.includes('counts as 1') &&
        review.findings[3].title.includes('Guardians') && review.findings[3].reason.includes('contributes 0'), review);
    const marked = '-- 😀 COUNT(*)\r\n' + grouped.replace('COUNT(g.GuardianId)', 'count( /* key */ [g].[GuardianId] )') + ';';
    const evidence = check(marked).evidence;
    for (const part of ['COUNT(*)', 'count( /* key */ [g].[GuardianId] )', 'GROUP BY s.StudentId', 'LEFT JOIN dbo.Guardian AS g']) {
        record('Exact grouped SQL evidence ' + part, evidence.some(e => e.source === 'SQL' && e.span.start === marked.lastIndexOf(part) &&
            marked.slice(e.span.start, e.span.end) === part), evidence);
    }
    record('Count evidence includes the argument declaration', evidence.some(e => e.source === 'DDL' &&
        ddl.slice(e.span.start, e.span.end) === 'GuardianId INT NOT NULL PRIMARY KEY'));
    for (const expr of ['COUNT(*)', 'COUNT(g.GuardianId)']) {
        const single = check(grouped.replace('s.StudentId, ' + counts, expr + ', s.StudentId'));
        record('Single count before key ' + expr, single.findings.length === 3 && single.findings[2].title === expr, single);
    }
    for (const intent of ['exactly', 'at-most']) {
        for (const [sql, padded] of [[grouped.replace('LEFT', 'INNER'), false],
            [grouped.replace(' GROUP', ' AND g.ActiveFlag=1 GROUP'), true],
            [grouped.replace(' GROUP', ' WHERE g.ActiveFlag=1 GROUP'), false]]) {
            const r = check(sql, ddl, intent);
            record('Missing group versus zero ' + intent + ' ' + sql, r.findings.length === 4 &&
                r.findings[0].warning === (!padded && intent === 'exactly') && r.findings[0].reason.includes('no group') === !padded &&
                r.findings[3].reason.includes('contributes 0') === padded && !r.findings[1].warning, r);
        }
    }
    const score = check(countField, nullable);
    record('Nullable values can give zero on real matches', !!((_o = score.findings[3]) === null || _o === void 0 ? void 0 : _o.reason.includes('real matches can give 0')), score);
    const onlyNull = check(countField.replace(' GROUP', ' WHERE g.ActiveFlag IS NULL GROUP'), nullable);
    const nonNull = check(countField.replace(' GROUP', ' WHERE g.ActiveFlag IS NOT NULL GROUP'), nullable);
    record('Same-column tests narrow count inputs', ((_q = (_p = onlyNull.bounds) === null || _p === void 0 ? void 0 : _p.counts) === null || _q === void 0 ? void 0 : _q[1].kind) === 'null' &&
        ((_s = (_r = nonNull.bounds) === null || _r === void 0 ? void 0 : _r.counts) === null || _s === void 0 ? void 0 : _s[1].kind) === 'non-null');
    const anti = grouped.replace(' GROUP', ' WHERE g.GuardianId IS NULL GROUP');
    const absent = check(anti.replace('LEFT', 'INNER'));
    record('Only padded rows count as one and zero', (_t = check(anti).findings[3]) === null || _t === void 0 ? void 0 : _t.reason.includes('count is 0'));
    record('Impossible INNER reports no count', absent.findings.filter(f => f.rule === 'count' && f.reason.includes('no count')).length === 2, absent);
    for (const outer of [false, true])
        for (const unique of [false, true])
            for (const intent of ['exactly', 'at-most']) {
                const schema = parseSchema(unique ? ddl.replace('StudentId INT NOT NULL,', 'StudentId INT NOT NULL UNIQUE,') : ddl);
                const r = reviewPastedJoin(schema, outer ? left : base, intent);
                const [inclusion, repetition] = r.findings;
                const plan = queryBuildPlan({ result: schema, selections: [{ entityId: 'DBO.STUDENT', column: 'StudentId' },
                        { entityId: 'DBO.GUARDIAN', column: 'GuardianId' }] });
                plan.joins[0].joinType = outer ? 'left' : 'inner';
                const builder = reviewJoin(schema, plan, intent, { grouped: false, distinct: false, rowLimit: 0 });
                record('Pasted and builder bounds ' + [outer, unique, intent].join('/'), r.findings.length === 2 && inclusion.state === (outer ? 'proven' : 'possible') && inclusion.warning === (!outer && intent === 'exactly') &&
                    repetition.state === (unique ? 'proven' : 'possible') && repetition.warning === !unique &&
                    JSON.stringify(r.findings) === JSON.stringify(builder.findings), r);
            }
    const reversed = '/* 😀 */ SELECT [s].[StudentId] FROM [dbo].[Student] s LEFT OUTER JOIN dbo.Guardian g ' +
        'ON s.StudentId = g.StudentId; -- WHERE ignored';
    const r = check(reversed);
    record('Reversed operands, brackets, parent-only projection and exact source ranges', r.findings.length === 2 &&
        r.evidence.some(e => e.source === 'SQL' && reversed.slice(e.span.start, e.span.end) === '[s].[StudentId]') &&
        r.evidence.some(e => e.source === 'DDL' && ddl.slice(e.span.start, e.span.end).startsWith('FOREIGN KEY')), r);
    const none = check(base.replace('INNER ', ''), ddl, '');
    record('No implicit expectation or warning', none.key === 'dbo.Student.StudentId' && !none.findings.length && none.joinType === 'inner', none);
    const parallel = ddl.replace('ActiveFlag INT NOT NULL,', 'ActiveFlag INT NOT NULL, OtherId INT NOT NULL REFERENCES dbo.Student(StudentId),');
    const alt = check(base.replace('g.StudentId =', 'g.OtherId ='), parallel);
    record('Written pair selects the matching parallel FK', alt.findings.length === 2 && alt.findings[1].reason.includes('OtherId'), alt);
    const filtered = check(left, ddl + 'CREATE UNIQUE INDEX ix ON dbo.Guardian(StudentId) WHERE ActiveFlag=1;');
    record('Filtered index keeps preservation but withholds repetition bound', ((_u = filtered.findings[0]) === null || _u === void 0 ? void 0 : _u.state) === 'proven' && ((_v = filtered.findings[1]) === null || _v === void 0 ? void 0 : _v.state) === 'unsupported', filtered);
    const superset = check(left, ddl.replace('FOREIGN KEY', 'UNIQUE (StudentId, ActiveFlag), FOREIGN KEY'));
    record('Unique superset cannot prove a single match', ((_w = superset.findings[1]) === null || _w === void 0 ? void 0 : _w.state) === 'possible', superset);
}
//# sourceMappingURL=join-select.js.map