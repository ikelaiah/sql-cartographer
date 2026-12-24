"use strict";
function runPastedJoinFixtures(record) {
    var _a, _b, _c;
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
    for (const tail of ['WHERE g.ActiveFlag = 1', 'AND g.ActiveFlag = 1', 'OR 1=1', 'GROUP BY s.StudentId', 'ORDER BY s.Fee',
        'UNION SELECT 1', 'JOIN dbo.Student t ON t.StudentId = g.StudentId', '; SELECT 1', '/* unfinished']) {
        blocked(tail, left + ' ' + tail);
    }
    const hidden = '-- 😀 JOIN in comment\r\n' + left + ' /* WHERE */ WHERE g.ActiveFlag=1';
    const stop = check(hidden);
    record('WHERE boundary links to the real token', stop.state === 'unsupported' && stop.evidence.some(e => e.source === 'SQL' && hidden.slice(e.span.start, e.span.end) === 'WHERE' && e.span.start === hidden.lastIndexOf('WHERE')), stop);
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
    record('Filtered index keeps preservation but withholds repetition bound', ((_a = filtered.findings[0]) === null || _a === void 0 ? void 0 : _a.state) === 'proven' && ((_b = filtered.findings[1]) === null || _b === void 0 ? void 0 : _b.state) === 'unsupported', filtered);
    const superset = check(left, ddl.replace('FOREIGN KEY', 'UNIQUE (StudentId, ActiveFlag), FOREIGN KEY'));
    record('Unique superset cannot prove a single match', ((_c = superset.findings[1]) === null || _c === void 0 ? void 0 : _c.state) === 'possible', superset);
}
//# sourceMappingURL=join-select.js.map