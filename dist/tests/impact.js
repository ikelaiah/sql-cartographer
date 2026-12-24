"use strict";
/* One consumer is a statement, even if a column is projected twice. */
function runImpactFixtures(record) {
    var ddl = 'CREATE TABLE dbo.Student (Id INT, Fee INT);\nCREATE TABLE archive.Student (Id INT, Fee INT);';
    var query = '-- Fee 😀\r\nSELECT s.Fee, s.[Fee] AS Copy FROM dbo.Student AS s;';
    var other = 'SELECT Fee FROM archive.Student;';
    var dynamic = "EXEC(@sql);";
    function check(texts, drop = false, baseline = ddl) {
        var schema = parseSchema(baseline);
        var files = texts.map(function (text, i) { return { id: i, name: 'fees.sql', text: text }; });
        var before = JSON.stringify([files, schema]);
        var search = analyseImpact(schema, 'DBO.STUDENT', 'Fee', files, drop);
        var step = search.next();
        while (!step.done)
            step = search.next();
        if (before !== JSON.stringify([files, schema]))
            throw new Error('Impact mutated an input');
        return step.value;
    }
    var files = [query, other, dynamic];
    var uses = check(files);
    var drop = check(files, true);
    record('uses and drop keep one consumer, two locations and one independent gap', uses.findings.length === 1 && uses.findings[0].effect === 'use' && drop.findings.length === 1 &&
        drop.findings[0].effect === 'lost' && drop.gaps.length === 1 && drop.gaps[0].sourceId === 2, drop);
    var refs = drop.findings[0].references;
    record('UTF-16 file offsets survive comments, CRLF and quoted identifiers', refs.length === 2 && refs[0].start === query.indexOf('s.Fee') + 2 &&
        refs.map(function (r) { return query.slice(r.start, r.end); }).join() === 'Fee,[Fee]', refs);
    var reverse = check(files.slice().reverse());
    record('same filenames and import order do not merge sources', reverse.findings.length === 1 && reverse.findings[0].sourceId === 2 && check([query, query]).findings.length === 2);
    var combined = other + '\r\nGO\r\n' + query + dynamic;
    var partial = check([combined], true);
    record('source spans stay file-relative across batches and partial inputs', partial.findings.length === 1 && partial.findings[0].references[0].start === combined.indexOf('s.Fee') + 2 &&
        partial.gaps.length === 1 && partial.coverage[0].status === 'Partial', partial);
    var control = check([other, dynamic]);
    record('no inferred archive or dynamic edge', !control.findings.length && control.gaps.length === 1);
    ['SELECT Fee FROM Student', 'SELECT f.Fee FROM dbo.Student s', 'SELECT * FROM dbo.Student',
        'SELECT Fee FROM dbo.Student WHERE Id=1', 'SELECT Fee FROM dbo.Student JOIN dbo.X ON 1=1',
        'SELECT Fee FROM school.dbo.Student', 'SELECT Fee FROM dbo.Missing', 'SELECT fee FROM dbo.Student',
        "SELECT 'Fee' FROM dbo.Student", 'SELECT Fee FROM dbo.Student /*',
        'USE archive; SELECT Fee FROM dbo.Student', 'SELECT Fee FROM [dbo.Student]',
        'CREATE PROCEDURE p AS BEGIN SELECT 1; SELECT Fee FROM dbo.Student; END'].forEach(function (text) {
        var result = check([text], true);
        record('withhold unsupported impact for ' + text, !result.findings.length && result.gaps.length > 0, result);
    });
    [ddl + ddl, ddl.replace('Fee INT', 'Fee INT, Fee INT'), ddl.replace('Fee INT', 'Price INT'),
        ddl + 'DROP TABLE dbo.Student;', ddl + 'ALTER TABLE dbo.Student DROP COLUMN Fee;', ddl + 'USE other;'].forEach(function (text) {
        var result = check([query], true, text);
        record('ambiguous or absent target never proves a loss', !!result.blocked && !result.findings.length, result);
    });
    var bracketed = check(['SELECT [s].[Fee] FROM [dbo].[Student] [s]']);
    record('bracketed names and implicit table alias bind', bracketed.findings.length === 1, bracketed);
    var split = check([query + query]);
    record('separate statements retain distinct consumer locations', split.findings.length === 2, split);
}
//# sourceMappingURL=impact.js.map