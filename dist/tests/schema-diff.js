"use strict";
function runSchemaComparisonFixtures(record) {
    var school = 'CREATE TABLE dbo.Student (Id INT PRIMARY KEY, Fee INT);';
    var archive = school.replace('dbo', 'archive');
    var before = school + archive, after = before.replace('Fee', 'Tuition');
    function compare(a = before, b = after, left = true, right = true, same = true) {
        var job = compareSchemaColumns({ text: a, complete: left }, { text: b, complete: right }, same);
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
        school.replace('Fee', 'fee'), school.replace('Student', 'student'), school.replace('Fee INT', 'Fee VARCHAR(12)'),
        school.replace('Fee INT', 'Fee INT REFERENCES dbo.Missing(Id)'), school.replace('Fee INT', 'Fee INT DEFAULT 0')]) {
        var uncertain = compare(before, changed + archive);
        record('quarantine conflicting or unsupported declarations ' + changed.slice(-40), !uncertain.counts.added && !uncertain.counts.removed && uncertain.counts.gaps === 1 &&
            uncertain.groups.length === 2 && uncertain.groups[0].name === 'archive.Student', uncertain.counts);
    }
    var missing = compare(before, archive);
    record('unpaired tables do not inflate column counts', missing.counts.gaps === 1 && missing.counts.matched === 1 &&
        !missing.counts.removed && !!missing.groups[1].issue);
    var local = compare(before, after.replace('archive.Student (Id INT', 'archive.Student (Id TEXT'));
    record('isolated unsupported list preserves other verified differences', local.counts.matched === 1 && local.counts.removed === 1 && local.counts.added === 1 && local.counts.gaps === 1);
}
//# sourceMappingURL=schema-diff.js.map