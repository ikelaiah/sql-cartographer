"use strict";
/* One consumer is a statement, even if a column is projected twice. */
function runImpactFixtures(record) {
    var _a, _b, _c, _d;
    var ddl = 'CREATE TABLE dbo.Student (Id INT, Fee INT);\nCREATE TABLE archive.Student (Id INT, Fee INT);';
    var query = '-- Fee 😀\r\nSELECT s.Fee, s.[Fee] AS Copy FROM dbo.Student AS s;';
    var other = 'SELECT Fee FROM archive.Student;';
    var dynamic = "EXEC(@sql);";
    function check(texts, drop = false, baseline = ddl, column = 'Fee', catalogue = '') {
        var schema = parseSchema(baseline);
        var files = texts.map(function (text, i) { return { id: i, name: 'fees.sql', text: text }; });
        var before = JSON.stringify([files, schema]);
        var search = analyseImpact(schema, 'DBO.STUDENT', column, files, drop, catalogue ? parseCatalogue(catalogue).catalogue : undefined);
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
    ['SELECT Fee FROM Student', 'SELECT f.Fee FROM dbo.Student s',
        'SELECT Fee FROM dbo.Student JOIN dbo.X ON 1=1',
        'SELECT Fee FROM school.dbo.Student', 'SELECT Fee FROM dbo.Missing', 'SELECT fee FROM dbo.Student',
        'SELECT Fee FROM dbo.Student /*',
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
    function roles(result) {
        return result.findings.map(function (f) { return f.references.map(function (r) { return r.role; }).join(); }).join('|');
    }
    var clauses = 'SELECT s.Id, SUM(s.Fee) AS Total FROM dbo.Student s JOIN dbo.Student t ON s.Id=t.Fee ' +
        'WHERE s.Fee>0 GROUP BY s.Id, s.Fee HAVING SUM(t.Fee)>1 ORDER BY s.Id, t.Fee DESC';
    var scoped = check([clauses], true);
    record('retain all six roles over a self-join and second list items', roles(scoped) === 'Projection,Join,Filter,Grouping,Having,Ordering' && !scoped.gaps.length &&
        scoped.findings[0].references.every(function (ref) { return clauses.slice(ref.start, ref.end) === 'Fee'; }), scoped);
    record('predicate-only Fee is no projection', roles(check(['SELECT Id FROM dbo.Student WHERE Fee>0'])) === 'Filter' &&
        roles(check(['SELECT Fee FROM dbo.Student WHERE Id=1'])) === 'Projection');
    var ambiguous = check(['SELECT Fee FROM dbo.Student a JOIN archive.Student b ON a.Id=b.Id']);
    record('ambiguous input never guessed', !ambiguous.findings.length && ambiguous.gaps.length === 1, ambiguous);
    var uncertain = check(['SELECT Id AS Fee FROM dbo.Student ORDER BY Fee, 1']);
    record('ordering aliases and ordinals stay uncertain', !uncertain.findings.length && uncertain.gaps.length === 2, uncertain);
    var literalAliases = check(['SELECT 1 Fee FROM dbo.Student ORDER BY Fee',
        "SELECT 'x' [Fee] FROM dbo.Student", 'SELECT Fee = Id FROM dbo.Student ORDER BY Fee']);
    record('literal and assignment aliases do not bind to same-named inputs', !literalAliases.findings.length && literalAliases.gaps.length === 2, literalAliases);
    var existence = ['SELECT COUNT(*) FROM dbo.Student', "SELECT 'Fee' FROM dbo.Student"];
    record('existence-only reads match the table but no column', roles(check(existence, true, ddl, null)) === 'Table read|Table read' && !check(existence, true).findings.length);
    var stars = check(['SELECT * FROM dbo.Student', 'SELECT s.* FROM dbo.Student s', 'SELECT Fee*2 FROM dbo.Student'], true);
    record('wildcards warn about shape and multiplication uses a named column', roles(stars) === 'Wildcard|Wildcard|Projection' && stars.findings.map(function (f) { return f.effect; }).join() === 'shape,shape,lost', stars);
    var tableDrop = check([clauses], true, ddl, null);
    record('table drop counts self-join once with both sources and column references', tableDrop.findings.length === 1 && tableDrop.findings[0].references.filter(function (r) { return r.role === 'Table read'; }).length === 2, tableDrop);
    var writes = ['UPDATE dbo.Student SET Fee=Fee+@delta WHERE Id=@id',
        'INSERT INTO dbo.Student(Id,Fee) VALUES(1,@fee)', 'INSERT dbo.Student VALUES(2,3)',
        'DELETE FROM dbo.Student WHERE Id=1', 'DELETE dbo.Student WHERE Fee=0'];
    var written = check(writes, true);
    record('write targets, inputs, positional risk and DELETE filters have distinct roles', roles(written) === 'Update,Assignment input|Insert|Positional insert|Filter' &&
        written.findings[2].effect === 'shape' && check(writes, true, ddl, null).findings.length === 5, written);
    var writer = 'CREATE PROCEDURE dbo.SetFee @amount INT AS BEGIN UPDATE dbo.Student SET Fee=@amount; ' +
        'UPDATE archive.Student SET Fee=@amount; END;';
    var procedure = check([writer], true);
    record('a second write in a procedure is not a dependency', roles(procedure) === 'Update' && procedure.findings[0].references[0].start === writer.indexOf('Fee=@'), procedure);
    var synonym = 'SELECT p.Fee FROM dbo.Pupil p';
    var meta = 'dbo.Student TABLE dbo.Pupil';
    var canonical = check([query], true, ddl, 'Fee', meta);
    record('exact catalogue identity corroborates the declared table', ((_a = canonical.findings[0]) === null || _a === void 0 ? void 0 : _a.references[0].evidence) === 'Catalogue · dbo.Student', canonical);
    var duplicate = check([query], true, ddl, 'Fee', '[{"name":"dbo.Student"},{"name":"dbo.Student"}]');
    record('duplicate JSON identity prevents an exact loss', !duplicate.findings.length && duplicate.gaps.length === 1, duplicate);
    var via = check([synonym], true, ddl, 'Fee', meta);
    record('synonym retains provenance until catalogue is detached', roles(via) === 'Projection' &&
        ((_b = via.findings[0].references[0].evidence) === null || _b === void 0 ? void 0 : _b.includes('dbo.Pupil')) === true && check([synonym]).gaps.length === 1, via);
    [meta + '\narchive.Student TABLE dbo.Pupil', 'dbo.Student TABLE dbo.pupil',
        'school.dbo.Student TABLE dbo.Pupil', 'dbo.Student TABLE [dbo.Pupil]',
        'db1.dbo.Student TABLE\ndb2.dbo.Student TABLE'].forEach(function (cat) {
        var unverified = check([synonym], true, ddl, 'Fee', cat);
        record('inexact catalogue cannot promote an edge', !unverified.findings.length && unverified.gaps.length === 1, cat);
    });
    var fk = 'CREATE TABLE dbo.Student (Id INT, Fee INT, PRIMARY KEY(Fee,Id));' +
        'CREATE TABLE dbo.Payment (A INT, B INT, C INT, ' +
        'CONSTRAINT FK1 FOREIGN KEY(A,B) REFERENCES dbo.Student(Fee,Id),' +
        'CONSTRAINT FK2 FOREIGN KEY(C,B) REFERENCES dbo.Student(Fee,Id));';
    var pairs = check([], true, fk);
    record('parallel FKs preserve reversed referenced positions', roles(pairs) === 'Referenced FK|Referenced FK' &&
        ((_c = pairs.findings[0].constraint) === null || _c === void 0 ? void 0 : _c.includes('dbo.Payment.A → dbo.Student.Fee')) === true &&
        fk.slice(pairs.findings[1].statement.start, pairs.findings[1].statement.end).includes('FK2'), pairs);
    var cycle = ddl + 'ALTER TABLE dbo.Student ADD FOREIGN KEY(Fee) REFERENCES archive.Student(Id);' +
        'ALTER TABLE archive.Student ADD FOREIGN KEY(Id) REFERENCES dbo.Student(Fee);';
    var cyclic = check([], true, cycle);
    record('cycles yield direct endpoints only', roles(cyclic) === 'Local FK|Referenced FK', cyclic);
    var shared = 'CREATE TABLE dbo.Student (Id INT PRIMARY KEY, Fee INT UNIQUE);' +
        'CREATE TABLE dbo.Payment (A INT, CONSTRAINT A1 FOREIGN KEY(A) REFERENCES dbo.Student(Id),' +
        'CONSTRAINT A2 FOREIGN KEY(A) REFERENCES dbo.Student(Fee));';
    var sameLocal = check([], true, shared);
    record('grouped diagram keys preserve each declaration for impact', parseSchema(shared).relationships.length === 1 && sameLocal.findings.length === 1 &&
        ((_d = sameLocal.findings[0].constraint) === null || _d === void 0 ? void 0 : _d.includes('A2')) === true && check([], true, shared, null).findings.length === 2, sameLocal);
    ['dbo.Missing(Id)', 'archive.Student(Id,Fee)', 'archive.Student(Id) ON DELETE RESTRICT'].forEach(function (ref) {
        var gap = check([], true, ddl + 'ALTER TABLE dbo.Student ADD FOREIGN KEY(Fee) REFERENCES ' + ref + ';');
        record('unknown or unsupported FK stays a gap', !gap.findings.length && gap.gaps.length === 1, gap);
    });
}
//# sourceMappingURL=impact.js.map