"use strict";
function runPastedJoinFixtures(record) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0, _1, _2, _3, _4, _5, _6, _7, _8, _9, _10, _11, _12, _13, _14, _15;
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
    const schools = 'CREATE TABLE dbo.Student(SchoolId INT NOT NULL, StudentId INT NOT NULL, PRIMARY KEY(SchoolId, StudentId));' +
        'CREATE TABLE dbo.Guardian(GuardianId INT NOT NULL PRIMARY KEY, School INT NOT NULL, Pupil INT NOT NULL, ' +
        'FOREIGN KEY(School, Pupil) REFERENCES dbo.Student(SchoolId, StudentId));';
    const schoolJoin = 'SELECT s.StudentId, s.SchoolId FROM dbo.Student s LEFT JOIN dbo.Guardian g ON g.Pupil=s.StudentId';
    const complete = schoolJoin + ' AND s.SchoolId=g.School';
    const full = check(complete, schools);
    record('Composite pairs bind in either order and direction', full.key === 'dbo.Student (SchoolId, StudentId)' &&
        ((_a = full.findings[0]) === null || _a === void 0 ? void 0 : _a.state) === 'proven' && ((_b = full.findings[1]) === null || _b === void 0 ? void 0 : _b.warning) && full.evidence.filter(e => e.label.startsWith('ON equality')).length === 2, full);
    const partial = check(schoolJoin, schools);
    record('Partial equality identifies the missing pair without a proof', !partial.findings.length &&
        !!((_c = partial.message) === null || _c === void 0 ? void 0 : _c.includes('s.SchoolId = g.School')) && partial.evidence.some(e => e.source === 'DDL'), partial);
    const swapped = check(complete.replace('g.School', 'g.Pupil').replace('g.Pupil', 'g.School'), schools);
    record('Swapped pair is diagnosed', !swapped.findings.length && !!((_d = swapped.message) === null || _d === void 0 ? void 0 : _d.includes('Mismatched pair')), swapped);
    blocked('duplicate term', complete + ' AND g.Pupil=s.StudentId', schools);
    blocked('conflicting term', complete.replace('g.School', 'g.Pupil'), schools);
    blocked('partial projection', complete.replace(', s.SchoolId', ''), schools);
    blocked('filtered composite', complete + ' WHERE g.Pupil=7', schools);
    const parallelSchools = schools.replace('FOREIGN KEY', 'OtherSchool INT NOT NULL, OtherPupil INT NOT NULL, ' +
        'FOREIGN KEY(OtherSchool, OtherPupil) REFERENCES dbo.Student(SchoolId, StudentId), FOREIGN KEY');
    blocked('mixed pairs from competing foreign keys', complete.replace('g.Pupil', 'g.OtherPupil'), parallelSchools);
    record('A full pair selects one of two relationships', check(complete, parallelSchools).findings.length === 2);
    for (const tuple of ['School', 'Pupil, School', 'School, Pupil, GuardianId']) {
        const r = check(complete, schools.replace('FOREIGN KEY', 'UNIQUE(' + tuple + '), FOREIGN KEY'));
        record('Child unique coverage ' + tuple, ((_e = r.findings[1]) === null || _e === void 0 ? void 0 : _e.state) === (tuple.includes('GuardianId') ? 'possible' : 'proven'), r);
    }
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
    record('Nullable IS NULL can keep real matches', !!((_f = nullTest.findings[0]) === null || _f === void 0 ? void 0 : _f.reason.includes('and real matches')), nullTest);
    const first = left.replace('ON ', 'ON [g].[ActiveFlag] = +1 AND ');
    const reordered = check(first);
    record('Filter can precede FK equality', ((_g = reordered.findings[0]) === null || _g === void 0 ? void 0 : _g.state) === 'proven' &&
        reordered.evidence.some(e => first.slice(e.span.start, e.span.end) === 'ON [g].[ActiveFlag] = +1'), reordered);
    for (const op of ['=', '<>', '!=', '<', '>', '<=', '>=']) {
        const r = check(left + ' WHERE g.ActiveFlag ' + op + ' -1;');
        record('Signed integer ' + op, r.findings.length === 2 && r.findings.every(f => f.warning), r);
    }
    const uniqueFlag = ddl.replace('FOREIGN KEY', 'UNIQUE(StudentId, ActiveFlag), FOREIGN KEY');
    record('Equality fixes a child key or completes a unique pair', ((_h = check(left + ' WHERE g.GuardianId=7').findings[1]) === null || _h === void 0 ? void 0 : _h.state) === 'proven' &&
        ((_j = check(hidden, uniqueFlag).findings[1]) === null || _j === void 0 ? void 0 : _j.state) === 'proven' &&
        ((_k = check(hidden.replace('=1', '<>1'), uniqueFlag).findings[1]) === null || _k === void 0 ? void 0 : _k.state) === 'possible');
    record('Impossible comparison pads only with LEFT ON', check(left + ' AND g.ActiveFlag > 2147483647').findings.filter(f => f.state === 'proven' && !f.warning).length === 2 &&
        ((_l = check(left + ' WHERE g.ActiveFlag < -2147483648').findings[0]) === null || _l === void 0 ? void 0 : _l.title) === 'No result rows');
    record('Singleton ranges fix keys but broad ranges do not', ((_m = check(left + ' WHERE g.GuardianId > 2147483646').findings[1]) === null || _m === void 0 ? void 0 : _m.state) === 'proven' &&
        ((_o = check(left + ' WHERE g.GuardianId < -2147483647').findings[1]) === null || _o === void 0 ? void 0 : _o.state) === 'proven' &&
        ((_p = check(left + ' WHERE g.GuardianId >= -2147483648').findings[1]) === null || _p === void 0 ? void 0 : _p.state) === 'possible');
    const uniqueNull = check(left + ' WHERE g.ActiveFlag IS NULL', nullable.replace('FOREIGN KEY', 'UNIQUE(StudentId, ActiveFlag), FOREIGN KEY'));
    record('T-SQL unique pair limits NULL combinations without implying absence', ((_q = uniqueNull.findings[0]) === null || _q === void 0 ? void 0 : _q.reason.includes('and real matches')) && ((_r = uniqueNull.findings[1]) === null || _r === void 0 ? void 0 : _r.state) === 'proven', uniqueNull);
    record('Filtered index cannot prove one qualifying match', ((_s = check(hidden, ddl + 'CREATE UNIQUE INDEX ix ON dbo.Guardian(StudentId) WHERE ActiveFlag=1;').findings[1]) === null || _s === void 0 ? void 0 : _s.state) === 'unsupported');
    const counts = 'COUNT(*) AS JoinedRows, COUNT(g.GuardianId) Guardians';
    const grouped = left.replace('s.Fee, g.GuardianId', counts) + ' GROUP BY s.StudentId';
    for (const invalid of ['COUNT(DISTINCT g.GuardianId)', 'COUNT(1)', 'COUNT()', 'COUNT(g.*)', 'COUNT(GuardianId)',
        'COUNT(g.GuardianId + 1)', 'COUNT(g.GuardianId, g.StudentId)', 'COUNT(s.StudentId)', 'COUNT(x.GuardianId)',
        'COUNT(g.guardianid)', 'COUNT(g.Missing)', 'COUNT(*) OVER (PARTITION BY s.StudentId)', 'SUM(g.GuardianId + 1)',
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
    record('Nullable values can give zero on real matches', !!((_t = score.findings[3]) === null || _t === void 0 ? void 0 : _t.reason.includes('real matches can give 0')), score);
    const onlyNull = check(countField.replace(' GROUP', ' WHERE g.ActiveFlag IS NULL GROUP'), nullable);
    const nonNull = check(countField.replace(' GROUP', ' WHERE g.ActiveFlag IS NOT NULL GROUP'), nullable);
    record('Same-column tests narrow count inputs', ((_v = (_u = onlyNull.bounds) === null || _u === void 0 ? void 0 : _u.counts) === null || _v === void 0 ? void 0 : _v[1].kind) === 'null' &&
        ((_x = (_w = nonNull.bounds) === null || _w === void 0 ? void 0 : _w.counts) === null || _x === void 0 ? void 0 : _x[1].kind) === 'non-null');
    const anti = grouped.replace(' GROUP', ' WHERE g.GuardianId IS NULL GROUP');
    const absent = check(anti.replace('LEFT', 'INNER'));
    record('Only padded rows count as one and zero', (_y = check(anti).findings[3]) === null || _y === void 0 ? void 0 : _y.reason.includes('count is 0'));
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
    const payments = ddl + 'CREATE TABLE dbo.Payment (PaymentId INT NOT NULL PRIMARY KEY, StudentId INT NOT NULL, ' +
        'Amount INT NOT NULL, FOREIGN KEY(StudentId) REFERENCES dbo.Student(StudentId));';
    const siblings = left.replace('g.GuardianId', 'g.GuardianId, p.PaymentId') + ' LEFT JOIN dbo.Payment p ON s.StudentId=p.StudentId';
    const totals = siblings.replace('s.Fee, g.GuardianId, p.PaymentId', 'SUM(p.Amount) AS Paid') + ' GROUP BY s.StudentId';
    const paid = check(totals, payments);
    const fee = check(totals.replace('p.Amount', 's.Fee'), payments);
    record('SUM binds the amount owner separately from its group', ((_0 = (_z = paid.bounds) === null || _z === void 0 ? void 0 : _z.sum) === null || _0 === void 0 ? void 0 : _0.key) === 'dbo.Payment.PaymentId' &&
        paid.key === 'dbo.Student.StudentId' && ((_1 = paid.findings[1]) === null || _1 === void 0 ? void 0 : _1.state) === 'proven' && !paid.findings[1].warning &&
        ((_2 = paid.findings[2]) === null || _2 === void 0 ? void 0 : _2.reason.includes('2 contributions')) && !paid.findings[2].warning &&
        paid.findings[2].reason.includes('SUM returns NULL') && paid.findings[2].reason.includes('dbo.Guardian'), paid);
    record('Explicit contribution intent warns independently', !!paid.bounds &&
        pastedJoinFindings(paid.bounds, 'at-most', true)[2].warning && !pastedJoinFindings(paid.bounds, '', true).length, paid);
    record('Parent amount repeats across both children', ((_4 = (_3 = fee.bounds) === null || _3 === void 0 ? void 0 : _3.sum) === null || _4 === void 0 ? void 0 : _4.key) === fee.key &&
        !!((_5 = fee.findings[2]) === null || _5 === void 0 ? void 0 : _5.reason.includes('6 contributions')) && !fee.findings[2].reason.includes('returns NULL'), fee);
    const single = check(grouped.replace(counts, 'SUM(g.ActiveFlag)'));
    record('One child cannot multiply its own source key', ((_6 = single.findings[2]) === null || _6 === void 0 ? void 0 : _6.state) === 'proven' &&
        single.findings[2].reason.includes('NULL'), single);
    const uniqueGuardian = payments.replace('ActiveFlag INT NOT NULL', 'ActiveFlag INT NOT NULL UNIQUE, UNIQUE(StudentId)');
    record('Unique sibling caps repetitions', ((_7 = check(totals, uniqueGuardian).findings[2]) === null || _7 === void 0 ? void 0 : _7.state) === 'proven');
    record('A later branch can be the first multiplier', (_8 = check(totals.replace('p.Amount', 's.Fee'), uniqueGuardian).findings[2]) === null || _8 === void 0 ? void 0 : _8.reason.startsWith('dbo.Payment'));
    const reversedSum = check(totals.replace('p.Amount', 'g.ActiveFlag'), payments);
    record('Second child can multiply the first', (_9 = reversedSum.findings[2]) === null || _9 === void 0 ? void 0 : _9.reason.includes('3 contributions'), reversedSum);
    const filteredSum = check(totals, payments + 'CREATE UNIQUE INDEX ix ON dbo.Guardian(StudentId) WHERE ActiveFlag=1;');
    record('Uncertain sibling key prevents SUM proof', ((_10 = filteredSum.findings[2]) === null || _10 === void 0 ? void 0 : _10.state) === 'unsupported', filteredSum);
    for (const expr of ['SUM(DISTINCT p.Amount)', 'AVG(p.Amount)', 'SUM(p.Amount), SUM(s.Fee)', 'SUM(p.Amount), COUNT(*)',
        'COUNT(*), SUM(p.Amount)', 'SUM(x.Amount)', 'SUM(p.Missing)', 'SUM(*)', 'SUM(p.Amount*2)']) {
        blocked(expr, totals.replace('SUM(p.Amount)', expr), payments);
    }
    blocked('SUM with filter', totals.replace('GROUP', 'WHERE p.Amount>0 GROUP'), payments);
    blocked('SUM without source PK', totals, payments.replace('PaymentId INT NOT NULL PRIMARY KEY', 'PaymentId INT NOT NULL'));
    blocked('nullable SUM', totals, payments.replace('Amount INT NOT NULL', 'Amount INT NULL'));
    blocked('SUM over decimal', totals, payments.replace('Amount INT', 'Amount DECIMAL(10,2)'));
    blocked('child chain', siblings.replace('s.StudentId=p.StudentId', 'g.StudentId=p.StudentId'), payments);
    blocked('cross-branch condition', siblings + ' AND p.PaymentId=g.GuardianId', payments);
    blocked('second branch filter', siblings + ' WHERE p.Amount=20', payments);
    blocked('first branch filter', siblings.replace(' LEFT JOIN dbo.Payment', ' AND g.ActiveFlag=1 LEFT JOIN dbo.Payment'), payments);
    blocked('repeated child', left + ' JOIN dbo.Guardian h ON h.StudentId=s.StudentId', payments);
    blocked('a third join', siblings + ' JOIN dbo.Student t ON t.StudentId=p.StudentId', payments);
    blocked('sibling COUNT', siblings.replace('s.Fee, g.GuardianId, p.PaymentId', 'COUNT(*)') + ' GROUP BY s.StudentId', payments);
    blocked('linked declarations', siblings, payments.replace('Amount INT NOT NULL', 'Amount INT NOT NULL, G INT NOT NULL REFERENCES dbo.Guardian(GuardianId)'));
    for (const a of ['left', 'inner'])
        for (const b of ['left', 'inner']) {
            for (const u of [false, true])
                for (const v of [false, true]) {
                    const text = payments.replace('ActiveFlag INT', (u ? 'UNIQUE(StudentId), ' : '') + 'ActiveFlag INT')
                        .replace('Amount INT', (v ? 'UNIQUE(StudentId), ' : '') + 'Amount INT');
                    const schema = parseSchema(text);
                    const plan = queryBuildPlan({ result: schema, selections: [{ entityId: 'DBO.STUDENT', column: 'StudentId' },
                            { entityId: 'DBO.GUARDIAN', column: 'GuardianId' }, { entityId: 'DBO.PAYMENT', column: 'PaymentId' }] });
                    plan.joins[0].joinType = a;
                    plan.joins[1].joinType = b;
                    const builder = reviewJoin(schema, plan, 'exactly', { grouped: false, distinct: false, rowLimit: 0 });
                    const sql = siblings.replace('LEFT JOIN dbo.Guardian', a + ' JOIN dbo.Guardian').replace('LEFT JOIN dbo.Payment', b + ' JOIN dbo.Payment');
                    const review = check(sql, text);
                    record('Sibling builder parity ' + [a, b, u, v].join('/'), review.findings.length === 2 && review.findings.every((f, i) => { var _a; return f.state === ((_a = builder.findings[i]) === null || _a === void 0 ? void 0 : _a.state) && f.warning === builder.findings[i].warning; }) &&
                        review.findings[0].warning === (a === 'inner' || b === 'inner') && review.findings[1].warning === !(u && v), review);
                }
        }
    const alt = check(base.replace('g.StudentId =', 'g.OtherId ='), parallel);
    record('Written pair selects the matching parallel FK', alt.findings.length === 2 && alt.findings[1].reason.includes('OtherId'), alt);
    const filtered = check(left, ddl + 'CREATE UNIQUE INDEX ix ON dbo.Guardian(StudentId) WHERE ActiveFlag=1;');
    record('Filtered index keeps preservation but withholds repetition bound', ((_11 = filtered.findings[0]) === null || _11 === void 0 ? void 0 : _11.state) === 'proven' && ((_12 = filtered.findings[1]) === null || _12 === void 0 ? void 0 : _12.state) === 'unsupported', filtered);
    const superset = check(left, ddl.replace('FOREIGN KEY', 'UNIQUE (StudentId, ActiveFlag), FOREIGN KEY'));
    record('Unique superset cannot prove a single match', ((_13 = superset.findings[1]) === null || _13 === void 0 ? void 0 : _13.state) === 'possible', superset);
    for (const dialect of ['tsql', 'postgres', 'db2', 'sqlite']) {
        const sqlite = dialect === 'sqlite';
        const text = sqlite ? ddl.replace(/dbo\./g, 'main.').replace('REFERENCES main.', 'REFERENCES ') : ddl;
        const sql = sqlite ? base.replace(/dbo\./g, 'main.') : base;
        const run = (statement, input = text) => reviewPastedJoin(parseSchema(input), statement, 'exactly', dialect);
        const folded = run(sql.toUpperCase());
        record(dialect + ' bare case rules', dialect === 'tsql' ? !!folded.message : folded.findings.length === 2, folded);
        const quoted = dialect === 'tsql' ? '[Student]' : '"Student"';
        const table = sqlite ? 'main.' : 'dbo.';
        const delimited = sql.replace(table + 'Student', table + quoted);
        const delimitedDDL = text.replace(/\bStudent\b/g, quoted);
        const bound = run(delimited, delimitedDDL);
        record(dialect + ' delimited table and exact offsets', bound.findings.length === 2 && bound.evidence.some(item => item.source === 'SQL' && delimited.slice(item.span.start, item.span.end) === 's.StudentId'), bound);
        const mixed = run(delimited.replace(quoted, quoted.toUpperCase()), delimitedDDL);
        record(dialect + ' quoted case rules', sqlite ? mixed.findings.length === 2 : !!mixed.message, mixed);
        record(dialect + ' rejects the wrong delimiter', !!run(sql.replace('g.GuardianId', dialect === 'tsql' ? 'g."GuardianId"' : 'g.[GuardianId]')).message);
        record(dialect + ' rejects case collisions', !!run(sql, text + 'CREATE TABLE ' + table + 'student (Id INT NOT NULL);').message);
        const nulls = run(sql + ' WHERE g.ActiveFlag IS NULL', text.replace('ActiveFlag INT NOT NULL', 'ActiveFlag INT NULL, UNIQUE(StudentId, ActiveFlag)'));
        record(dialect + ' NULL uniqueness boundary', ((_14 = nulls.findings[1]) === null || _14 === void 0 ? void 0 : _14.state) === (dialect === 'tsql' ? 'proven' : 'possible'), nulls);
        if (sqlite) {
            record('SQLite blocks attached namespaces and qualified FK targets', !!run(sql, text.replace('REFERENCES Student', 'REFERENCES main.Student')).message &&
                !!run(sql.replace(/main\./g, 'other.'), text.replace(/main\./g, 'other.')).message);
            record('SQLite does not infer NOT NULL from INT PRIMARY KEY', !!run(sql + ' WHERE g.GuardianId IS NULL', text.replace('GuardianId INT NOT NULL', 'GuardianId INT')).message);
            record('SQLite compares beyond the signed 32-bit domain', ((_15 = run(sql + ' WHERE g.ActiveFlag>2147483647')
                .findings[0]) === null || _15 === void 0 ? void 0 : _15.state) === 'possible');
        }
        const model = run(sql).example;
        record(dialect + ' complete unfiltered example binding', !!model && model.projection.length === 3, model);
        record(dialect + ' forbids lossy examples', !run(sql + ' WHERE g.ActiveFlag=1').example &&
            !run(sql.replace('s.Fee, g.GuardianId', 'COUNT(*)') + ' GROUP BY s.StudentId').example);
    }
    const model = check(siblings, payments).example;
    if (model) {
        const search = searchBoundExamples(model, 'exactly');
        const result = search.next();
        record('Pasted sibling search yields for cancellation', !result.done && result.value === 64);
        const halted = searchBoundExamples(model, 'exactly', 0).next();
        record('Pasted search interruption is inconclusive', !!halted.done && halted.value.status === 'interrupted');
    }
    const bounded = check(left, ddl.replace('StudentId INT NOT NULL,', 'StudentId INT NOT NULL UNIQUE,')).example;
    const ended = bounded && searchBoundExamples(bounded, 'at-most').next();
    record('Exhaustion is distinct from a structural proof', !!(ended === null || ended === void 0 ? void 0 : ended.done) && ended.value.status === 'exhausted');
    record('Unsupported declarations prevent examples', !check(base, ddl.replace('Fee INT NOT NULL', 'Fee INT NOT NULL DEFAULT 1')).example);
    record('Composite and grouped SUM examples remain unavailable', !full.example && !paid.example);
}
//# sourceMappingURL=join-select.js.map