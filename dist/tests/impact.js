"use strict";
/* One consumer is a statement, even if a column is projected twice. */
function runImpactFixtures(record) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0, _1, _2, _3;
    var ddl = 'CREATE TABLE dbo.Student (Id INT, Fee INT);\nCREATE TABLE archive.Student (Id INT, Fee INT);';
    var query = '-- Fee 😀\r\nSELECT s.Fee, s.[Fee] AS Copy FROM dbo.Student AS s;';
    var other = 'SELECT Fee FROM archive.Student;';
    var dynamic = "EXEC(@sql);";
    function check(texts, drop = false, baseline = ddl, column = 'Fee', catalogue = '', options = {}) {
        var schema = parseSchema(baseline);
        var files = texts.map(function (text, i) { return { id: i, name: 'fees.sql', text: text }; });
        var before = JSON.stringify([files, schema]);
        var search = analyseImpact(schema, 'DBO.STUDENT', column, files, drop, catalogue ? parseCatalogue(catalogue).catalogue : undefined, options);
        var step = search.next();
        while (!step.done)
            step = search.next();
        if (before !== JSON.stringify([files, schema]))
            throw new Error('Impact mutated an input');
        return step.value;
    }
    var files = [query, other, dynamic];
    const contactDDL = 'CREATE TABLE dbo.Student (Id INT, Email VARCHAR(100) NULL);' +
        'CREATE TABLE archive.Student (Id INT, Email VARCHAR(100) NULL);';
    const contactRead = 'SELECT Address FROM dbo.vContact;';
    function nullCheck(texts) {
        return check(texts, false, contactDDL, 'Email', '', { dialect: 'tsql', nullability: true });
    }
    const nullWrites = ['INSERT INTO dbo.Student (Email,Id) VALUES(NULL,1);',
        'INSERT INTO dbo.Student (Id,Email) VALUES(2,DEFAULT);',
        'INSERT INTO dbo.Student (Id) VALUES(3);',
        'UPDATE dbo.Student SET Email=@email WHERE Id=4;',
        "UPDATE dbo.Student SET Email='NULL';",
        'UPDATE dbo.Student SET Id=5, Email=NULL;',
        'INSERT INTO archive.Student (Id) VALUES(1);'];
    const writeReview = nullCheck(nullWrites);
    const nullChange = { attribute: 'Nullability', before: { value: 'NULL', span: { start: 0, end: 4 } },
        after: { value: 'NOT NULL', span: { start: 0, end: 8 } }, defaultKind: 'non-null literal', warning: 'Check writes.' };
    record('only omission or DEFAULT can use a declared default, and DEFAULT NULL offers no protection', nullabilityReason(writeReview.findings[0], nullChange).includes('does not replace') &&
        nullabilityReason(writeReview.findings[1], nullChange).includes('non-null default') &&
        nullabilityReason(writeReview.findings[2], Object.assign(Object.assign({}, nullChange), { defaultKind: 'NULL' })).includes('declared default is NULL') &&
        nullabilityReason(writeReview.findings[3], nullChange).includes('value is unknown'));
    const writeRefs = writeReview.findings.map(f => f.references[0].nullUse);
    record('named writes bind the corresponding tuple slot, defaults, omitted columns and unknown inputs', !writeReview.gaps.length && writeRefs.map(r => r === null || r === void 0 ? void 0 : r.kind).join() === 'Explicit NULL,DEFAULT,Omitted,Unknown value,Literal,Explicit NULL' &&
        writeRefs.map((r, i) => nullWrites[i].slice(r.start, r.end)).join('|') === "NULL|DEFAULT|(Id)|@email|'NULL'|NULL" &&
        !check([nullWrites[2]], false, contactDDL, 'Email').findings.length, writeReview);
    const unbound = nullCheck(['INSERT INTO dbo.Student (Bad) VALUES (1);', 'INSERT INTO dbo.Student (Id,Id) VALUES(1,2);',
        'INSERT INTO dbo.Student (Id) VALUES(1,2);', 'INSERT INTO dbo.Student (Id) VALUES(1),(2);',
        'INSERT INTO dbo.Student VALUES(1,NULL);']);
    record('invalid lists and positional inserts never invent an omission or value', unbound.gaps.length === 4 &&
        unbound.findings.length === 1 && unbound.findings[0].effect === 'shape' && !unbound.findings[0].references[0].nullUse, unbound);
    const nullReads = nullCheck(['SELECT COUNT(Email) FROM dbo.Student;', 'SELECT COUNT(*) FROM dbo.Student;',
        'SELECT COUNT(COALESCE(Email,0)) FROM dbo.Student;',
        'SELECT s.Id FROM dbo.Student s WHERE s.Email IS NOT NULL;',
        'SELECT a.Id FROM archive.Student a JOIN dbo.Student s ON a.Email=s.Email;',
        'SELECT p.Email,c.Email FROM dbo.Student p LEFT JOIN dbo.Student c ON p.Id=c.Id WHERE c.Email IS NULL;']);
    const nullRefs = nullReads.findings.map(f => f.references);
    record('COUNT, simple NULL tests and join operands are classified per bound alias', !nullReads.gaps.length && nullRefs.length === 5 && ((_a = nullRefs[0][0].nullUse) === null || _a === void 0 ? void 0 : _a.kind) === 'COUNT' && !nullRefs[1][0].nullUse &&
        ((_b = nullRefs[2][0].nullUse) === null || _b === void 0 ? void 0 : _b.kind) === 'IS NOT NULL' && ((_c = nullRefs[3][0].nullUse) === null || _c === void 0 ? void 0 : _c.kind) === 'Equality join' &&
        !nullRefs[4][0].outer && nullRefs[4][1].outer && nullRefs[4][2].outer && ((_d = nullRefs[4][2].nullUse) === null || _d === void 0 ? void 0 : _d.kind) === 'IS NULL', nullReads);
    const outerView = nullCheck(['CREATE VIEW dbo.vContact AS SELECT s.Email AS Address FROM archive.Student a LEFT JOIN dbo.Student s ON s.Id=a.Id;',
        'SELECT COUNT(Address) FROM dbo.vContact;']);
    record('outer join evidence follows a plain view alias into COUNT', (_e = outerView.findings[1]) === null || _e === void 0 ? void 0 : _e.references.some(r => { var _a; return r.mapped && r.outer && ((_a = r.nullUse) === null || _a === void 0 ? void 0 : _a.kind) === 'COUNT'; }), outerView);
    const contactView = 'CREATE VIEW dbo.vContact AS SELECT Email AS Address FROM dbo.Student;';
    const projected = check([contactView, contactRead], false, contactDDL, 'Email');
    const predicate = check(['CREATE VIEW dbo.vContact AS SELECT Id AS Address FROM dbo.Student WHERE Email=@search;',
        contactRead], false, contactDDL, 'Email');
    record('an alias can transmit a narrower value but a filter cannot', projected.findings.length === 2 && predicate.findings.length === 2 &&
        capacityReason(projected.findings[1]).includes('Uses a mapped output') &&
        capacityReason(predicate.findings[1]).includes('No value mapping') &&
        !predicate.findings[1].references.some(r => r.mapped), predicate);
    const unmapped = nullCheck(['CREATE VIEW dbo.vContact AS SELECT Id AS Address FROM dbo.Student WHERE Email IS NOT NULL;',
        'SELECT COUNT(Address) FROM dbo.vContact;']);
    record('a filter-only dependency does not transfer NULL assumptions to unrelated outputs', unmapped.findings.length === 2 && nullabilityReason(unmapped.findings[1], nullChange).includes('No value mapping'));
    const contactUses = check(['CREATE PROC dbo.SetContact AS BEGIN UPDATE dbo.Student SET Email=@v WHERE Email=@old; END;',
        'SELECT s.Id FROM dbo.Student s JOIN archive.Student a ON s.Email=a.Email;',
        'SELECT Email FROM archive.Student;', dynamic, 'SELECT * FROM dbo.Student;',
        'INSERT INTO dbo.Student VALUES (1,@v);'], false, contactDDL, 'Email');
    const reasons = contactUses.findings.map(f => capacityReason(f));
    record('length review preserves multiple roles and leaves implicit and dynamic uses unproven', contactUses.gaps.length === 1 && contactUses.findings.length === 4 && reasons[0].includes('Write target') && reasons[0].includes('Comparison') &&
        reasons[1].includes('Comparison') && reasons.slice(2).every(r => r.includes('No individual value')), contactUses);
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
    record('exact catalogue identity corroborates the declared table', ((_f = canonical.findings[0]) === null || _f === void 0 ? void 0 : _f.references[0].evidence) === 'Catalogue · dbo.Student', canonical);
    var duplicate = check([query], true, ddl, 'Fee', '[{"name":"dbo.Student"},{"name":"dbo.Student"}]');
    record('duplicate JSON identity prevents an exact loss', !duplicate.findings.length && duplicate.gaps.length === 1, duplicate);
    var via = check([synonym], true, ddl, 'Fee', meta);
    record('synonym retains provenance until catalogue is detached', roles(via) === 'Projection' &&
        ((_g = via.findings[0].references[0].evidence) === null || _g === void 0 ? void 0 : _g.includes('dbo.Pupil')) === true && check([synonym]).gaps.length === 1, via);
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
        ((_h = pairs.findings[0].constraint) === null || _h === void 0 ? void 0 : _h.includes('dbo.Payment.A → dbo.Student.Fee')) === true &&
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
        ((_j = sameLocal.findings[0].constraint) === null || _j === void 0 ? void 0 : _j.includes('A2')) === true && check([], true, shared, null).findings.length === 2, sameLocal);
    ['dbo.Missing(Id)', 'archive.Student(Id,Fee)', 'archive.Student(Id) ON DELETE RESTRICT'].forEach(function (ref) {
        var gap = check([], true, ddl + 'ALTER TABLE dbo.Student ADD FOREIGN KEY(Fee) REFERENCES ' + ref + ';');
        record('unknown or unsupported FK stays a gap', !gap.findings.length && gap.gaps.length === 1, gap);
    });
    var view = 'CREATE VIEW dbo.vFees AS SELECT s.Id, s.Fee AS Amount FROM dbo.Student s;';
    var invoice = 'SELECT Amount FROM dbo.vFees;';
    var nextView = 'CREATE VIEW dbo.vInvoice AS SELECT Amount AS Cost FROM dbo.vFees;';
    var reader = 'SELECT Cost FROM dbo.vInvoice;';
    var chain = [view, nextView, reader];
    for (const order of [chain, chain.slice().reverse()]) {
        var path = check(order, true);
        var mapping = (_k = path.findings[0]) === null || _k === void 0 ? void 0 : _k.references[0];
        record('view hops preserve both aliases and the original spans regardless of attachment order', !path.gaps.length && path.findings.map(function (f) { return f.distance; }).join() === '1,2,3' &&
            path.findings[2].effect === 'exposure' && path.findings[2].references[0].mapped === true &&
            ((_l = path.findings[1].references[0].output) === null || _l === void 0 ? void 0 : _l.name) === 'Cost' && ((_m = mapping === null || mapping === void 0 ? void 0 : mapping.output) === null || _m === void 0 ? void 0 : _m.name) === 'Amount' &&
            view.slice(mapping.start, mapping.end) === 'Fee' && view.slice(mapping.output.start, mapping.output.end) === 'Amount', path);
    }
    var fromDDL = check([invoice], true, ddl + view);
    record('a view declared in schema DDL retains file-relative coordinates', ((_o = fromDDL.findings[0]) === null || _o === void 0 ? void 0 : _o.sourceId) === IMPACT_DDL_ID && ((_p = fromDDL.findings[1]) === null || _p === void 0 ? void 0 : _p.distance) === 2 &&
        fromDDL.findings[0].references[0].start === ddl.length + view.indexOf('Fee AS'), fromDDL);
    var filter = check(['CREATE VIEW dbo.vFees AS SELECT Id AS Amount FROM dbo.Student WHERE Fee>0', invoice], true);
    record('a predicate exposes availability without an output mapping', ((_q = filter.findings[0]) === null || _q === void 0 ? void 0 : _q.references[0].role) === 'Filter' && ((_r = filter.findings[1]) === null || _r === void 0 ? void 0 : _r.effect) === 'exposure' &&
        !filter.findings[1].references.some(function (r) { return r.mapped; }), filter);
    var missing = check([invoice], true), conflict = check([invoice, view, view], true);
    record('missing and competing producers establish no path', !missing.findings.length && missing.gaps.length === 1 && !conflict.findings.length && conflict.gaps.length === 3, conflict);
    var diamond = [view, nextView, nextView.replace('vInvoice', 'vOther'),
        'SELECT a.Cost, b.Cost FROM dbo.vInvoice a JOIN dbo.vOther b ON a.Cost=b.Cost', other];
    for (const fileset of [diamond, diamond.slice().reverse()]) {
        var fork = check(fileset, true);
        var end = fork.findings[3];
        record('diamond keeps stable shortest parents and excludes the archive', fork.findings.length === 4 && end.distance === 3 && ((_s = end.parents) === null || _s === void 0 ? void 0 : _s.map(function (p) { return fork.findings[p.index].name; }).join()) === 'dbo.vInvoice,dbo.vOther' &&
            end.parents.every(function (p) { return p.references.some(function (r) { return r.role === 'Join'; }); }), fork);
    }
    var mixed = check([view, 'SELECT s.Fee, v.Amount FROM dbo.Student s JOIN dbo.vFees v ON s.Id=v.Id'], true);
    record('a direct reader retains the downstream alternative without double counting', mixed.findings.length === 2 && mixed.findings.every(function (f) { return f.distance === 1; }) &&
        mixed.findings.some(function (f) { var _a; return ((_a = f.parents) === null || _a === void 0 ? void 0 : _a.length) === 1; }), mixed);
    var calls = check([writer, 'CREATE PROC dbo.Bill AS BEGIN EXEC dbo.SetFee 10; END;',
        'EXEC dbo.Bill;', dynamic], true);
    record('callers inherit only availability exposure and dynamic EXEC has no target', roles(calls) === 'Update|Call|Call' && calls.findings[2].effect === 'exposure' && calls.gaps.length === 1, calls);
    var reportCall = check(['EXEC dbo.Invoice', view, 'CREATE PROC dbo.Invoice AS SELECT Amount FROM dbo.vFees'], true);
    record('a named reader can expose its caller without a parameter mapping', ((_t = reportCall.findings[2]) === null || _t === void 0 ? void 0 : _t.distance) === 3 && reportCall.findings[2].references[0].role === 'Call' &&
        !reportCall.findings[2].references[0].mapped, reportCall);
    var collisions = check([writer, writer, 'EXEC dbo.SetFee 10', query, view.replace('dbo.vFees', 'dbo.Student')], true);
    record('duplicate routines and shadowed declarations cannot establish an edge', !collisions.findings.length && collisions.gaps.length === 5, collisions);
    var recursive = check([writer.replace(' END;', ' EXEC dbo.Bill; END;'),
        'CREATE PROC dbo.Bill AS BEGIN EXEC dbo.SetFee 10; END;'], true);
    record('cycles stop at the visited procedure and preserve a back reference', recursive.findings.length === 2 && ((_u = recursive.findings[0].parents) === null || _u === void 0 ? void 0 : _u[0].index) === 1, recursive);
    var unsupported = ['CREATE TRIGGER dbo.T ON dbo.Student AFTER INSERT AS UPDATE dbo.Student SET Fee=1',
        'SELECT dbo.Compute(Fee) FROM dbo.Student', 'SELECT Fee FROM #Student',
        'WITH Student AS (SELECT 1 AS Fee) SELECT Fee FROM Student', 'EXEC SetFee 1'];
    var opaque = check(unsupported, true);
    record('unsupported triggers, functions, temp scopes, shadowing and short calls stay unknown', !opaque.findings.length && opaque.gaps.length === unsupported.length, opaque);
    var longChain = [view];
    for (var i = 0; i < 150; i++)
        longChain.push('CREATE VIEW dbo.v' + i + ' AS SELECT Amount FROM dbo.v' + (i ? i - 1 : 'Fees'));
    var deep = check(longChain.reverse(), true);
    record('long chains use predecessor links', deep.findings.length === 151 && deep.findings[150].distance === 151 &&
        ((_v = deep.findings[150].parents) === null || _v === void 0 ? void 0 : _v[0].index) === 149, deep.findings.length);
    var command = '  SELECT Amount FROM dbo.vFees WHERE Id &gt; 0  ';
    function reportXml(sql) {
        return '<r:Report xmlns:r="urn:school" Name="Fees"><r:DataSources><r:DataSource Name="School">' +
            '<r:ConnectionProperties><r:DataProvider>SQL</r:DataProvider></r:ConnectionProperties></r:DataSource></r:DataSources>' +
            '<!-- <r:DataSet Name="FeeList"><r:CommandText>' + sql + '</r:CommandText></r:DataSet> -->' +
            '<r:DataSets><r:DataSet Name="FeeList"><r:Query><r:DataSourceName>School</r:DataSourceName>' +
            '<r:CommandText>' + sql + '</r:CommandText></r:Query></r:DataSet></r:DataSets></r:Report>';
    }
    function school(reports, includeView = true, scope = 'same') {
        var texts = [writer, invoice, other + dynamic];
        if (includeView)
            texts.push(view);
        var inputs = texts.map(function (text, id) { return { text: text, id: id, name: id === 1 ? 'invoice.sql' : 'school.sql' }; });
        reports.forEach(function (text, i) { inputs.push({ text: text, id: 10 + i, name: 'fees.rdl', reportScope: scope }); });
        var run = analyseImpact(parseSchema(ddl), 'DBO.STUDENT', 'Fee', inputs, true);
        var step = run.next();
        while (!step.done)
            step = run.next();
        return step.value;
    }
    var xml = reportXml(command);
    var full = school([xml]);
    var dataset = full.findings.find(function (f) { return !!f.command; });
    var report = full.findings.find(function (f) { return f.name === 'Fees report'; });
    record('school gate counts two direct, three downstream and one opaque gap', full.findings.length === 5 && full.findings.filter(function (f) { return f.distance === 1; }).length === 2 &&
        (dataset === null || dataset === void 0 ? void 0 : dataset.distance) === 2 && (report === null || report === void 0 ? void 0 : report.distance) === 3 && full.gaps.length === 1 && full.gaps[0].sourceId === 2 &&
        !full.findings.some(function (f) { return f.sourceId === 2; }) &&
        full.findings[report.parents[0].index] === dataset, full);
    var decoded = dataset === null || dataset === void 0 ? void 0 : dataset.command, first = dataset === null || dataset === void 0 ? void 0 : dataset.references[0];
    record('decoded SQL and raw XML use independent coordinates in prefixed, repeated content', !!decoded && decoded.text === 'SELECT Amount FROM dbo.vFees WHERE Id > 0' &&
        decoded.text.slice(first.start, first.end) === 'Amount' && decoded.xml.start === xml.lastIndexOf('<r:CommandText>') &&
        xml.slice(decoded.xml.start, decoded.xml.end) === '<r:CommandText>' + command + '</r:CommandText>', decoded);
    var cdata = reportXml('<![CDATA[SELECT Amount FROM dbo.vFees WHERE Id > 0]]>');
    var two = school([cdata, xml]);
    record('same dataset and filenames in two reports stay separate', two.findings.length === 7 && two.findings.filter(function (f) { return !!f.command; }).length === 2 &&
        two.findings.some(function (f) { return f.command && cdata.slice(f.command.xml.start, f.command.xml.end).includes('CDATA'); }), two);
    var repeated = xml.replace('</r:DataSets>', xml.slice(xml.lastIndexOf('<r:DataSet Name='), xml.indexOf('</r:DataSets>'))
        .replace('FeeList', 'MoreFees') + '</r:DataSets>');
    var twice = school([repeated]);
    var containers = twice.findings.filter(function (f) { return !!f.command; });
    record('two identical commands have distinct XML spans and one report with both parents', containers.length === 2 && containers[0].command.xml.start !== containers[1].command.xml.start &&
        twice.findings.length === 6 && ((_w = twice.findings[5].parents) === null || _w === void 0 ? void 0 : _w.length) === 2, twice);
    var removed = school([xml], false);
    record('removing the definition removes invoice, dataset and owning report paths', removed.findings.length === 1 && removed.findings[0].name === 'dbo.SetFee' && removed.gaps.length === 3, removed);
    var unconfirmed = school([xml], true, 'unconfirmed');
    record('unconfirmed report scope never binds', unconfirmed.findings.length === 3 && unconfirmed.gaps.length === 2);
    var invalidReports = [xml.replace('>SQL<', '>ORACLE<'), reportXml('=Parameters!Sql.Value'), reportXml(''),
        xml.replace(/<r:Query>[\s\S]*?<\/r:Query>/, '<r:SharedDataSet><r:SharedDataSetReference>External</r:SharedDataSetReference></r:SharedDataSet>'),
        xml.replace('</r:Query>', '<r:CommandText>SELECT Id FROM dbo.Student</r:CommandText></r:Query>'),
        xml.replace('</r:Query>', '<r:CommandType>StoredProcedure</r:CommandType></r:Query>'),
        '<Report><DataSets>'];
    var unresolved = school(invalidReports);
    record('unknown providers, expressions, shared, missing, ambiguous and malformed commands stay gaps', unresolved.findings.length === 3 && unresolved.gaps.length === invalidReports.length + 1, unresolved);
    function rename(name, dialect = 'tsql', confirmed = true) {
        return { dialect: dialect, rename: { name: name, confirmed: confirmed } };
    }
    function changes(result) {
        return result.findings.map(function (f) {
            return f.references.map(function (r) {
                var _a;
                return ((_a = r.change) === null || _a === void 0 ? void 0 : _a.verdict) || f.effect;
            }).join();
        }).join('|');
    }
    for (const bad of ['', '   ', 'Fee', 'fee', 'Id', 'SELECT', 'TABLE', 'other.Tuition', '[a.b]', '[open',
        'X; DROP TABLE x', '/*fee*/New', '<b>x</b>', '[x; DELETE]', '"Tuition"', 'x'.repeat(129)]) {
        var rejected = check([query], false, ddl, 'Fee', '', rename(bad));
        record('invalid or conflicting name is blocked ' + bad, !!rejected.blocked && !rejected.findings.length, rejected);
    }
    var unconfirmedName = check([query], false, ddl, 'Fee', '', rename('Tuition', 'tsql', false));
    record('explicit confirmation is mandatory', !!unconfirmedName.blocked && !unconfirmedName.findings.length);
    var escaped = check(['SELECT [New]]Fee] FROM dbo.Student'], false, ddl, 'Fee', '', rename('[New]]Fee]'));
    record('escaped delimiters are one identifier', changes(escaped) === 'Newly bound' &&
        ((_x = escaped.rename) === null || _x === void 0 ? void 0 : _x.after) === 'dbo.Student.New]Fee' && impactNewName('[Order]', 'tsql') === 'Order', escaped);
    var sameName = 'SELECT Tuition FROM dbo.Student s JOIN dbo.Charges c ON s.Id=c.Id';
    var extra = ddl + 'CREATE TABLE dbo.Charges (Id INT, Tuition INT);';
    var ambiguousRename = check([sameName], false, extra, 'Fee', '', rename('Tuition'));
    record('an existing unqualified reference can become ambiguous', changes(ambiguousRename) === 'Newly ambiguous' &&
        ambiguousRename.findings[0].references[0].change.before === 'dbo.Charges.Tuition', ambiguousRename);
    var mixedRename = check(['SELECT Fee, Tuition FROM dbo.Student', 'SELECT * FROM dbo.Student',
        'INSERT INTO dbo.Student VALUES (1,2)', dynamic], false, ddl, 'Fee', '', rename('Tuition'));
    record('loss, new binding, shape, positional retention and opaque SQL stay separate', changes(mixedRename) === 'Lost,Newly bound|Shape risk|Retained' && mixedRename.gaps.length === 1, mixedRename);
    var revised = check([view.replace('s.Fee AS', 's.Tuition AS'), invoice], false, ddl, 'Fee', '', rename('Tuition'));
    var unchanged = check([view, invoice], false, ddl, 'Fee', '', rename('Tuition'));
    record('a separately supplied view can keep Amount valid for its reader', ((_y = revised.findings[0]) === null || _y === void 0 ? void 0 : _y.references[0].change.verdict) === 'Newly bound' && ((_z = revised.findings[1]) === null || _z === void 0 ? void 0 : _z.effect) === 'retained' &&
        ((_0 = unchanged.findings[0]) === null || _0 === void 0 ? void 0 : _0.references[0].change.verdict) === 'Lost' && ((_1 = unchanged.findings[1]) === null || _1 === void 0 ? void 0 : _1.effect) === 'exposure', revised);
    var tableAlias = 'SELECT s.Fee FROM dbo.Student AS s';
    var tableRename = check([tableAlias, tableAlias.replace('dbo.Student', 'dbo.Learner'), other], false, ddl, null, '', rename('Learner'));
    record('renaming a table rebinds both names without rewriting the explicit alias', changes(tableRename) === 'Lost,Lost|Newly bound,Newly bound' && tableRename.findings[0].references[0].start === tableAlias.indexOf('Fee') &&
        tableRename.findings[1].references[0].change.after === 'dbo.Learner.Fee', tableRename);
    var viaAlias = check([synonym], false, ddl, null, meta, rename('Learner'));
    record('an unchanged synonym retains its provenance and still targets the old name', changes(viaAlias) === 'Lost,Lost' && ((_2 = viaAlias.findings[0].references[0].evidence) === null || _2 === void 0 ? void 0 : _2.includes('Pupil')) === true, viaAlias);
    record('table proposals cannot replace another table, attached view or synonym', !!check([query], false, extra, null, '', rename('Charges')).blocked &&
        !!check([view], false, ddl, null, '', rename('vFees')).blocked && !!check([query], false, ddl, null, meta, rename('Pupil')).blocked);
    var pair = parseSchema(ddl).entities;
    var baseline = parseSchema(ddl);
    var binding = impactScope(baseline, baseline.entities[0], 'Fee', rename('Tuition'));
    var bound = binding.next();
    while (!bound.done)
        bound = binding.next();
    var bindingScope = bound.value;
    var firstUse = { start: 0, end: 3, table: pair[0], role: 'Projection', column: 'Fee' };
    record('equal spelling on a different source is a retarget', typeof bindingScope !== 'string' &&
        impactChange(firstUse, Object.assign(Object.assign({}, firstUse), { table: pair[1] }), bindingScope, false).verdict === 'Retargeted');
    for (const dialect of ['tsql', 'postgres', 'db2', 'sqlite']) {
        var quoted = dialect === 'tsql' ? '[Fee]' : '"Fee"';
        var table = dialect === 'tsql' ? 'dbo.[Student]' : 'dbo."Student"';
        var data = 'CREATE TABLE ' + table + ' (Id INT, ' + quoted + ' INT); CREATE TABLE archive.Student (Id INT, Fee INT);';
        var direct = 'SELECT s.' + quoted + ' FROM ' + table + ' AS s';
        var missingName = 'SELECT ' + quoted + ' FROM Student';
        var controls = [direct, other, missingName];
        var dialectOpts = { dialect: dialect };
        var profileView = check([view, invoice], true, ddl, 'Fee', '', dialectOpts);
        record(dialect + ' preserves named outputs through a view', profileView.findings.length === 2 &&
            profileView.findings[1].references[0].mapped && !profileView.gaps.length, profileView);
        var namedWrites = check(['UPDATE dbo.Student SET Fee=Fee+1', 'DELETE FROM dbo.Student WHERE Fee=1',
            'INSERT INTO dbo.Student (Id,Fee) VALUES (1,2)'], false, ddl, 'Fee', '', rename('Tuition', dialect));
        record(dialect + ' rechecks named writes', changes(namedWrites) === 'Lost,Lost|Lost|Lost' && !namedWrites.gaps.length, namedWrites);
        for (const col of ['Fee', null]) {
            var removedSymbol = check(controls, true, data, col, '', dialectOpts);
            var renamedSymbol = check(controls, false, data, col, '', rename(col ? 'Tuition' : 'Learner', dialect));
            record(dialect + ' drop ' + (col || 'table') + ' binds one target and leaves the short name unresolved', removedSymbol.findings.length === 1 && removedSymbol.findings[0].effect === 'lost' && removedSymbol.gaps.length === 1 &&
                removedSymbol.findings[0].sourceId === 0, removedSymbol);
            record(dialect + ' rename ' + (col || 'table') + ' rechecks exact identity only', renamedSymbol.findings.length === 1 && renamedSymbol.findings[0].sourceId === 0 &&
                renamedSymbol.findings[0].references[0].change.verdict === 'Lost' && renamedSymbol.gaps.length === 1, renamedSymbol);
        }
        var differentCase = check(['SELECT FEE FROM DBO.STUDENT'], true, ddl, 'Fee', '', dialectOpts);
        record(dialect + ' ordinary case follows the selected profile', dialect === 'tsql' ? differentCase.gaps.length === 1 : differentCase.findings.length === 1, differentCase);
        if (dialect !== 'tsql') {
            var quotedCase = check(['SELECT s."fee" FROM DBO."Student" AS s'], true, data, 'Fee', '', dialectOpts);
            record(dialect + ' quoted case is evaluated independently', dialect === 'sqlite' ? quotedCase.findings.length === 1 : !quotedCase.findings.length && quotedCase.gaps.length === 1, quotedCase);
            record(dialect + ' rejects wrong delimiters and decodes doubled quotes', !impactNewName('[Tuition]', dialect) && !!impactNewName('"Tu""ition"', dialect) &&
                !impactNewName('"A.B"', dialect) && !impactNewName('select', dialect));
            var unsupportedScope = check(['SELECT [Fee] FROM dbo.Student', writer], true, ddl, 'Fee', '', dialectOpts);
            record(dialect + ' unsupported T-SQL syntax remains unresolved', !unsupportedScope.findings.length && unsupportedScope.gaps.length === 2, unsupportedScope);
            var comparison = check(['SELECT Fee=Id FROM dbo.Student'], true, ddl, 'Fee', '', dialectOpts);
            record(dialect + ' cannot use a T-SQL assignment alias', !comparison.findings.length && comparison.gaps.length === 1, comparison);
        }
    }
    var sqliteStrings = check(['SELECT "Fee" FROM dbo.Student'], false, ddl, 'Fee', '', rename('Tuition', 'sqlite'));
    record('a SQLite double-quoted fallback stays uncertain', sqliteStrings.gaps.length === 1 && !sqliteStrings.findings.length);
    var context = { operation: 'drop', dialect: 'tsql', table: 'dbo.Student', column: 'Fee', catalogue: true };
    var index = impactIndex(full);
    var keyExport = buildImpactAssessment(pairs, impactIndex(pairs), context);
    record('export keeps ordered foreign key endpoints in both formats', ((_3 = keyExport.findings[1].keyPairs) === null || _3 === void 0 ? void 0 : _3[0].referenced) === 'dbo.Student.Fee' &&
        impactMarkdown(keyExport).includes('→ `dbo.Student.Id`'));
    var assessment = buildImpactAssessment(full, index, context);
    var jsonText = JSON.stringify(assessment);
    var exported = JSON.parse(jsonText);
    var markdown = impactMarkdown(assessment);
    record('full source-free assessment agrees on counts and coverage', exported.version === 1 && exported.scope === 'full' &&
        exported.counts.direct === 2 && exported.counts.downstream === 3 && exported.counts.unknown === 1 &&
        exported.completion === 'incomplete' && markdown.includes('2 direct · 3 downstream') &&
        !jsonText.includes('DataProvider') && !markdown.includes('CommandText') && !jsonText.includes('SELECT Amount'), exported.counts);
    record('each Markdown predecessor is identified by the same path ID as JSON', assessment.findings.every(function (f) {
        return f.paths.every(function (p) {
            return markdown.includes(p.id + ' · ' + p.from + ' → ' + f.id);
        });
    }) && assessment.findings.some(function (f) { return f.space === 'decoded SQL' && f.commandXml !== null; }));
    var longIndex = impactIndex(deep);
    var steps = impactRoute(longIndex, longIndex.incoming[150][0]);
    record('a predecessor chain past the page limit reaches the root in order', steps.length === 151 && steps[0].from === IMPACT_ROOT && steps[150].to === 150);
    var loop = impactIndex(recursive);
    record('a recursive route ends in one back-reference', impactRoute(loop, loop.incoming[0][1]).length === 3);
    var alt = buildImpactAssessment(fork, impactIndex(fork), context);
    record('alternate links survive export and a consumer counts once', alt.findings.length === 4 && alt.findings[3].alternatePaths === 1 && alt.findings[3].paths.length === 2, alt.counts);
    var hostile = school([xml.replace('Name="Fees"', 'Name="=HYPERLINK(&quot;private&quot;)"')
            .replace(/Name="FeeList"/g, 'Name="&lt;unsafe&gt;"')]);
    var secret = 'Server=internal;Password=keep_me_private';
    hostile.gaps.push({ sourceId: 1, reason: secret, span: { start: 0, end: 1 } });
    hostile.findings[0].references[0].evidence = 'C:\\catalogue_root\\credentials.txt';
    var redacted = buildImpactAssessment(hostile, impactIndex(hostile), Object.assign(Object.assign({}, context), { table: '../../private/sql' }));
    record('exports omit unsafe names, paths, diagnostics, raw XML and catalogue values', !/HYPERLINK|private|catalogue_root|credentials|unsafe|CommandText|Server=|Password=|<r:|SELECT Amount/i.test(JSON.stringify(redacted) + impactMarkdown(redacted)));
    var blockedExport = false;
    try {
        buildImpactAssessment(Object.assign(Object.assign({}, full), { blocked: 'invalid' }), index, context);
    }
    catch (error) {
        blockedExport = error instanceof Error && error.message.includes('blocked');
    }
    record('blocked results cannot be exported', blockedExport);
}
//# sourceMappingURL=impact.js.map