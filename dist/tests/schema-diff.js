"use strict";
function runSchemaComparisonFixtures(record) {
    var school = 'CREATE TABLE dbo.Student (Id INT PRIMARY KEY, Fee INT);';
    var archive = school.replace('dbo', 'archive');
    var before = school + archive, after = before.replace('Fee', 'Tuition');
    function compare(a = before, b = after, left = true, right = true, same = true, profile = 'tsql', oldSchemas = '', newSchemas = '', other = profile) {
        var job = compareSchemaColumns({ text: a, complete: left, dialect: profile, inventory: oldSchemas }, { text: b, complete: right, dialect: other, inventory: newSchemas }, same);
        var step = job.next();
        while (!step.done)
            step = job.next();
        return step.value;
    }
    var review = compare(), counts = review.counts;
    record('column changes survive identical diagram fingerprints', schemaFingerprint(parseSchema(before)) === schemaFingerprint(parseSchema(after)) &&
        counts.matched === 2 && counts.retained === 3 && counts.added === 1 && counts.removed === 1 && !counts.gaps, counts);
    function differences(a, b) {
        return compare(a, b).groups.map(function (g) { return g.differences.map(function (d) { return d.verdict; }).join(); }).join('|');
    }
    record('only dbo.Student changes, without an inferred rename', !review.groups[0].differences.length && review.groups[1].name === 'dbo.Student' &&
        differences(before, after) === '|Removed,Added' && differences(after, before) === '|Added,Removed');
    record('a skipped DROP cannot establish absence', !!compare(before, after + ' DROP TABLE dbo.Student;').blocked);
    for (const bad of ['', '-- no declarations', school + 'EXEC(@sql);', 'USE School;' + school,
        school + 'ALTER TABLE dbo.Student DROP COLUMN Fee;', school + '/* open', school.slice(0, -2),
        'CREATE TABLE Student(Id INT);', 'CREATE TABLE dbo.Other AS SELECT 1;', school + ' GO ' + archive,
        school.replace(';', '') + archive, school.replace('Fee INT', 'Fee INT,')]) {
        var blocked = compare(before, bad);
        record('block unsafe snapshot ' + bad.slice(-34), !!blocked.blocked && !blocked.groups.length && !!compare(bad, before).blocked);
    }
    record('different database scopes cannot establish a change', !!compare(before, after, true, true, false).blocked);
    var quoted = '-- DROP 😀\r\n' + archive + '\r\nGO\r\nCREATE TABLE [dbo].[Student] ([Id] BIGINT NOT NULL, [F]]ee] INTEGER NULL);';
    var replacement = quoted.replace('[F]]ee]', '[Tuition]');
    var pair = compare(quoted, replacement).groups[1];
    var span = pair.differences[0].before.span;
    record('quoted names retain exact UTF-16 source spans across CRLF and duplicate table suffixes', pair.name === 'dbo.Student' && quoted.slice(span.start, span.end) === '[F]]ee]' &&
        pair.differences[0].before.name === 'F]ee' && quoted.slice(pair.before.span.start, pair.before.span.end).startsWith('CREATE TABLE [dbo]'));
    record('name-only review ignores type, formatting, table order and column order', compare(before, archive + 'CREATE TABLE dbo.Student(Fee BIGINT, Id INTEGER);').counts.retained === 4 &&
        differences(before, before) === '|');
    var partial = compare(before, after, true, false);
    record('one-sided coverage only weakens claims of absence from that side', partial.counts.added === 1 && !partial.counts.removed && partial.counts.gaps === 1 &&
        partial.groups[1].differences[0].verdict === 'Only in Before' && compare(before, after, false, true).counts.removed === 1 &&
        compare(before, after, false, false).counts.gaps === 2);
    for (const changed of [school + school, school.replace('Fee INT', 'Fee INT, fee INT'),
        school.replace('Fee', 'fee'), school.replace('Student', 'student'), school.replace('Fee INT', 'Fee VARCHAR(x)'),
        school.replace('Fee INT', 'Fee INT REFERENCES dbo.Missing(Id)'), school.replace('Fee INT', 'Fee INT DEFAULT calc()')]) {
        var uncertain = compare(before, changed + archive);
        record('quarantine conflicting or unsupported declarations ' + changed.slice(-40), !uncertain.counts.added && !uncertain.counts.removed && uncertain.counts.gaps === 1 &&
            uncertain.groups.length === 2 && uncertain.groups[0].name === 'archive.Student', uncertain.counts);
    }
    var missing = compare(before, archive);
    record('unpaired tables do not inflate column counts', missing.counts.gaps === 1 && missing.counts.matched === 1 &&
        !missing.counts.removed && !!missing.groups[1].issue);
    var local = compare(before, after.replace('archive.Student (Id INT', 'archive.Student (Id INT, Id INT'));
    record('isolated unsupported list preserves other verified differences', local.counts.matched === 1 && local.counts.removed === 1 && local.counts.added === 1 && local.counts.gaps === 1);
    var wide = 'CREATE TABLE archive.Wide (' + Array.from({ length: 30 }, function (_, i) { return 'Col' + i + ' INT'; }).join(',') + ');';
    var expanded = compare(school, school + wide, true, true, true, 'tsql', 'dbo,archive');
    var omitted = compare(school + wide, school, true, true, true, 'tsql', '', 'dbo');
    var reversed = compare(school + wide, school, false, false, true, 'tsql', '', 'archive');
    record('one declared table change excludes its 30 child columns', expanded.counts.tablesAdded === 1 && !expanded.counts.added && expanded.groups[0].after.columns.size === 30 &&
        reversed.counts.tablesRemoved === 1 && !reversed.counts.removed && !reversed.counts.gaps);
    record('scope omissions cannot establish a dropped table', !omitted.counts.tablesRemoved && omitted.counts.gaps === 1 &&
        omitted.groups[0].membership === 'Only in Before' && !!compare(school, school, true, true, true, 'tsql', 'dbo.*').blocked);
    var viewChange = compare(before, archive + 'CREATE VIEW dbo.Student AS SELECT Id FROM archive.Student;', true, true, true, 'tsql', '', 'dbo');
    record('view substitution leaves a kind gap', viewChange.counts.gaps === 1 && !viewChange.counts.tablesRemoved &&
        viewChange.groups[1].issue.includes('View'));
    record('profile mismatch blocks all results', !!compare(school, school, true, true, true, 'postgres', '', '', 'db2').blocked);
    function attributes(old, next, profile = 'tsql') {
        return compare('CREATE TABLE dbo.Account (' + old + ');', 'CREATE TABLE dbo.Account (' + next + ');', true, true, true, profile);
    }
    var shorter = attributes('Name VARCHAR(100) NULL', 'Name VARCHAR(50) NOT NULL');
    for (const malformed of ['Id INT Fee INT', 'Id INT DEFAULT 1 Fee INT', 'Id INT DROP TABLE dbo.X']) {
        var unsafe = attributes('Id INT, Fee INT', malformed);
        record('ambiguous boundaries cannot prove a removal ' + malformed, !unsafe.counts.removed &&
            !!(unsafe.blocked || unsafe.counts.gaps), unsafe.counts);
    }
    var order = compare('CREATE TABLE a$.X (Id INT); CREATE TABLE a.X (Id INT);', 'CREATE TABLE a$.X (Id INT); CREATE TABLE a.X (Id INT);');
    record('schema components sort before object names', order.groups[0].name === 'a.X');
    var changedName = shorter.groups[0].differences[0];
    record('a shorter length and NOT NULL modify one column in two ways', shorter.counts.modified === 1 && shorter.counts.attributes === 2 && !shorter.counts.gaps &&
        changedName.changes.map(function (c) { return c.attribute; }).join() === 'Length,Nullability' &&
        changedName.changes[0].before.value === '100' && changedName.changes[0].after.value === '50', shorter.counts);
    var nullSpan = changedName.changes[1].after.span;
    record('attribute offsets refer to the exact side and original clause', shorter.after.text.slice(nullSpan.start, nullSpan.end) === 'NOT NULL');
    var reverse = attributes('Name VARCHAR(50) NOT NULL', 'Name VARCHAR(100) NULL');
    record('reversing matched columns reverses evidence', reverse.counts.attributes === 2 &&
        reverse.groups[0].differences[0].changes[0].after.value === '100');
    var money = attributes('Fee DECIMAL(12,2) DEFAULT 0', 'Fee DECIMAL(14,3) DEFAULT -1');
    record('precision, scale and literal default have separate ranges', money.counts.attributes === 3 &&
        money.groups[0].differences[0].changes.map(function (c) { return c.after.value; }).join() === '14,3,-1');
    record('newly supported type and literal are verified without a presence change', attributes('Fee INT', 'Fee VARCHAR(12)').counts.modified === 1 &&
        attributes('Fee INT', 'Fee INT DEFAULT 0').counts.attributes === 1);
    record('omitted length, MAX, omitted nullability and PK implication stay distinct', attributes('Name VARCHAR', 'Name VARCHAR(MAX)').counts.attributes === 1 &&
        attributes('Id INT PRIMARY KEY', 'Id INT NOT NULL PRIMARY KEY').counts.attributes === 1 &&
        !attributes('Id INT', 'Id INT PRIMARY KEY').counts.attributes);
    var opaqueDefault = attributes('Fee INT DEFAULT 0, Due INT', 'Fee INT DEFAULT dbo.Calc(1,2), Paid INT');
    record('an unknown expression suppresses only uncertain facts', opaqueDefault.counts.gaps === 1 &&
        !opaqueDefault.counts.modified && opaqueDefault.counts.removed === 1 && opaqueDefault.counts.added === 1, opaqueDefault.counts);
    record('literal strings retain spelling and do not split the table', attributes("Memo VARCHAR(30) DEFAULT 'a,b'", "Memo VARCHAR(30) DEFAULT 'A,b'").counts.attributes === 1);
    record('identity and generated flags are declaration evidence', attributes('Id INT', 'Id INT IDENTITY(1,1)').counts.attributes === 1 &&
        attributes('Id INT', 'Id INT GENERATED BY DEFAULT AS IDENTITY', 'db2').counts.attributes === 1 &&
        attributes('A INT,B INT', 'A INT,B INT GENERATED ALWAYS AS (A+1) STORED', 'postgres').counts.attributes === 1);
    var insertion = attributes('A INT,B INT', 'NewCol INT,A INT,B INT');
    var reordered = attributes('A INT,B INT', 'B INT,A INT');
    record('insertions shift ordinals without changing relative order', insertion.counts.shifted === 2 &&
        !insertion.counts.modified && insertion.counts.added === 1 && reordered.counts.modified === 2 &&
        reordered.groups[0].differences[0].changes[0].attribute === 'Order', insertion.counts);
    for (const profile of ['postgres', 'db2', 'sqlite']) {
        var upper = school.toUpperCase();
        var folded = compare(school, upper, true, true, true, profile);
        var exact = compare(school, school.replace('Fee', '"Fee"'), true, true, true, profile);
        var escaped = 'CREATE TABLE "School"."A""B" ("F""ee" INT);';
        var quoteCheck = compare(escaped, escaped, true, true, true, profile);
        record(profile + ' handles folded and delimited spelling independently', folded.counts.retained === 2 && quoteCheck.counts.retained === 1 &&
            exact.counts.gaps === (profile === 'sqlite' ? 0 : 1) && !exact.counts.removed, exact.counts);
        record(profile + ' rejects T-SQL delimiters and batch separators', !!compare(school, school.replace('Fee', '[Fee]'), true, true, true, profile).blocked &&
            !!compare(school, school + '\nGO\n' + archive, true, true, true, profile).blocked);
    }
}
//# sourceMappingURL=schema-diff.js.map