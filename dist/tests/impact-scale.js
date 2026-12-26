"use strict";
/* Deterministic school workload. The first two FK bands form parallel
   links to Student. Remaining links form a ring and seeded bridges. */
function impactWorkload(size) {
    var edges = size === 100 ? 200 : size === 500 ? 1500 : 4000;
    var consumers = size === 100 ? 100 : size === 500 ? 750 : 2000;
    var width = size - 2, seed = 1729;
    function table(i) { return (i % 2 ? 'billing' : 'dbo') + '.T' + i; }
    var ddl = ['CREATE TABLE dbo.Student(Id INT PRIMARY KEY, Fee INT UNIQUE);',
        'CREATE TABLE archive.Student(Id INT, Fee INT);'];
    for (var i = 0; i < width; i++) {
        var columns = ['Id INT PRIMARY KEY'], keys = [];
        for (var j = i; j < edges; j += width) {
            var col = 'K' + Math.floor(j / width);
            var parent = j < 2 * width ? 'dbo.Student(Fee)' : table((i + (j < 3 * width ? 1 : seed)) % width) + '(Id)';
            columns.push(col + ' INT');
            keys.push('CONSTRAINT FK' + j + ' FOREIGN KEY (' + col + ') REFERENCES ' + parent);
        }
        ddl.push('CREATE TABLE ' + table(i) + '(' + columns.concat(keys).join(',') + ');');
    }
    var statements = ['CREATE VIEW dbo.vFees AS SELECT Fee AS Amount FROM dbo.Student;',
        'SELECT Amount FROM dbo.vFees;', 'SELECT Fee FROM archive.Student;', 'EXEC(@sql);'];
    var sources = [{ id: 1, name: 'writer.sql',
            text: 'CREATE PROCEDURE dbo.SetFee @amount INT AS BEGIN UPDATE dbo.Student SET Fee=@amount; END;' }];
    if (size >= 500)
        statements.push('CREATE VIEW dbo.vLeft AS SELECT Amount AS Cost FROM dbo.vFees;', 'CREATE VIEW dbo.vRight AS SELECT Amount AS Cost FROM dbo.vFees;', 'SELECT a.Cost, b.Cost FROM dbo.vLeft a JOIN dbo.vRight b ON a.Cost=b.Cost;');
    if (size === 1000) {
        statements.push('SELECT Fee FROM #Pending;');
        sources.push({ id: 2, name: 'fees.rdl', reportScope: 'same', text: '<Report Name="Fees"><DataSources><DataSource Name="School"><ConnectionProperties>' +
                '<DataProvider>SQL</DataProvider></ConnectionProperties></DataSource></DataSources>' +
                '<DataSets><DataSet Name="FeeList"><Query><DataSourceName>School</DataSourceName>' +
                '<CommandText>SELECT Amount FROM dbo.vFees</CommandText></Query></DataSet></DataSets></Report>' });
    }
    // Count each procedure and embedded dataset once, excluding the report wrapper.
    var readers = consumers - statements.length - sources.length;
    for (var k = 0; k < readers; k++)
        statements.push('CREATE VIEW dbo.Reader' + ((k + seed) % readers) + ' AS SELECT Fee FROM dbo.Student;');
    sources.unshift({ id: 0, name: 'Pasted SQL', text: statements.join('\n') });
    var direct = readers + 2, downstream = 1 + (size >= 500 ? 3 : 0) + (size === 1000 ? 2 : 0), constraints = 2 * width;
    var findings = direct + downstream + constraints;
    // Each downstream SELECT also reads its producer table. The diamond
    // adds two simple reads and four column occurrences across two tables.
    var references = findings + 1 + (size >= 500 ? 2 + 5 : 0) + (size === 1000 ? 1 : 0);
    return { ddl: ddl.join('\n'), sources: sources, edges: edges, consumers: consumers, seed: seed,
        expected: { direct: direct, downstream: downstream, constraints: constraints, unknown: size === 1000 ? 2 : 1,
            references: references, findings: findings } };
}
// A separate dependency graph with one reader hub, a mutual call, an
// external source, a temporary table and an isolated view.
function estateWorkload(count) {
    const seed = 1729;
    const definitions = [
        'CREATE VIEW dbo.Root AS SELECT Id FROM dbo.ExternalSource;',
        'CREATE PROC ops.ApplyChanges AS BEGIN EXEC ops.Validate; UPDATE dbo.Root SET Id=1; END;',
        'CREATE PROC ops.Validate AS EXEC ops.ApplyChanges;',
        'CREATE PROC ops.Stage AS SELECT Id FROM #Pending;',
        'CREATE VIEW archive.Island AS SELECT 1 AS Id;'
    ];
    const readers = count - definitions.length;
    for (let i = 0; i < readers; i++) {
        const name = 'dbo.Reader' + String((i + seed) % readers).padStart(4, '0');
        definitions.push('CREATE VIEW ' + name + ' AS SELECT Id FROM dbo.Root;');
    }
    return { seed, count, readers, files: [{ name: 'estate.sql', text: definitions.join('\nGO\n') }] };
}
// Use the existing workload unchanged. The selected numeric change is
// separate from the supplied consumer SQL and diagram layout.
function numericWorkload(schema, api = { compareSchemaColumns, comparisonChanges, comparisonProposal }) {
    var _a;
    const before = { text: schema.text, complete: true, keysComplete: true, dialect: 'tsql' };
    const after = Object.assign(Object.assign({}, before), { text: schema.text.replace('Fee INT UNIQUE', 'Fee SMALLINT UNIQUE') });
    const work = api.compareSchemaColumns(before, after, true);
    let step = work.next();
    while (!step.done)
        step = work.next();
    const review = step.value, items = api.comparisonChanges(review);
    if (items.length !== 1)
        throw new Error('Expected one numeric difference');
    const proposal = api.comparisonProposal(schema, review, items, items[0], 1);
    if (typeof proposal === 'string')
        throw new Error(proposal);
    if (!((_a = proposal.numeric) === null || _a === void 0 ? void 0 : _a.rangeReduced) || proposal.column !== 'Fee')
        throw new Error('Expected a smaller integer range');
    return { proposal, after: after.text };
}
function comparisonWorkload(size) {
    var source = impactWorkload(size).ddl;
    var revised = source.replace('CREATE TABLE archive.Student(Id INT, Fee INT);', '')
        .replace(/Id INT PRIMARY KEY/g, 'Id BIGINT PRIMARY KEY')
        .replace('Fee INT UNIQUE', 'Tuition INT UNIQUE, Charge INT')
        .replace(/dbo\.Student\(Fee\)/g, 'dbo.Student(Tuition)');
    var coverage = { complete: true, keysComplete: true, inventory: 'dbo,billing' };
    var decision = { from: 'dbo.Student', to: 'dbo.Student', column: 'Fee', replacement: 'Tuition' };
    return { before: Object.assign(Object.assign({}, coverage), { text: source }), after: Object.assign(Object.assign({}, coverage), { text: revised }), decision };
}
function runImpactScaleFixtures(record) {
    var _a, _b, _c;
    for (const size of [100, 500, 1000]) {
        var pair = comparisonWorkload(size);
        function runComparison(right, decisions = []) {
            var work = compareSchemaColumns(pair.before, right, true, decisions);
            var part = work.next();
            while (!part.done)
                part = work.next();
            return part.value;
        }
        var unchanged = runComparison(pair.before);
        record(size + ' identical tables produce no differences', unchanged.counts.matched === size &&
            !unchanged.counts.gaps && !comparisonChanges(unchanged).length, unchanged.counts);
        var changed = runComparison(pair.after), totals = changed.counts;
        record(size + ' paired snapshots retain parallel links, ambiguous candidates and missing inventory', totals.matched === size - 1 && totals.modified === size - 1 && totals.attributes === size - 1 && totals.gaps === 1 &&
            totals.added === 2 && totals.removed === 1 && totals.keysModified === 2 * (size - 2) &&
            totals.keysAdded === 1 && totals.keysRemoved === 1 && ((_a = renameSources(changed.groups)[0]) === null || _a === void 0 ? void 0 : _a.targets.length) === 2 &&
            comparisonChanges(changed).length === 3 * size + 1, totals);
        var aligned = runComparison(pair.after, [pair.decision]);
        record(size + ' matched keys retain independent edits after confirmation', aligned.counts.keysModified === 0 &&
            aligned.counts.gaps === 1 && aligned.counts.added === 1 && !aligned.counts.removed && aligned.counts.columnsRenamed === 1 &&
            aligned.counts.modified === size - 1 && comparisonChanges(aligned).length === size + 2, aligned.counts);
        var data = impactWorkload(size), schema = parseSchema(data.ddl);
        var job = analyseImpact(schema, 'DBO.STUDENT', 'Fee', data.sources, true);
        var step = job.next();
        while (!step.done)
            step = job.next();
        var result = step.value, index = impactIndex(result);
        record(size + ' tables match independent FK, consumer and reference counts', schema.entities.length === size && schema.relationships.length === data.edges && !result.blocked &&
            JSON.stringify(data.expected) === JSON.stringify(index.counts), { relationships: schema.relationships.length, counts: index.counts, expected: data.expected, blocked: result.blocked });
        const { proposal } = numericWorkload(schema);
        const numeric = analyseImpact(schema, proposal.table.id, proposal.column, data.sources, false, undefined, { dialect: proposal.dialect });
        let scan = numeric.next();
        while (!scan.done)
            scan = numeric.next();
        const report = buildImpactAssessment(scan.value, impactIndex(scan.value), { operation: proposal.operation, dialect: proposal.dialect,
            table: proposal.table.name, column: proposal.column, catalogue: false, numeric: numericAssessment(proposal, scan.value) });
        record(size + ' tables preserve expected counts for numeric impact and identify the procedure writer', JSON.stringify(report.counts) === JSON.stringify(data.expected) && ((_b = report.numeric) === null || _b === void 0 ? void 0 : _b.family) === 'integer' &&
            report.numeric.after.minimum === '-32768' && report.findings.some(f => f.kind === 'procedure' && f.reason.includes('overflow')) &&
            !report.findings.some(f => f.reason.includes('loses a binding')), report.counts);
        var first = result.findings[index.order[0]], last = result.findings[index.order[index.counts.direct - 1]];
        record(size + ' tables retain deterministic reader order and all target links', (first === null || first === void 0 ? void 0 : first.name) === 'dbo.Reader0' && (last === null || last === void 0 ? void 0 : last.name) === 'dbo.vFees' &&
            ((_c = index.children.get(IMPACT_ROOT)) === null || _c === void 0 ? void 0 : _c.length) === data.expected.direct + data.expected.constraints, [first === null || first === void 0 ? void 0 : first.name, last === null || last === void 0 ? void 0 : last.name]);
    }
}
//# sourceMappingURL=impact-scale.js.map