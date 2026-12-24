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
function runImpactScaleFixtures(record) {
    var _a;
    for (const size of [100, 500, 1000]) {
        var data = impactWorkload(size), schema = parseSchema(data.ddl);
        var job = analyseImpact(schema, 'DBO.STUDENT', 'Fee', data.sources, true);
        var step = job.next();
        while (!step.done)
            step = job.next();
        var result = step.value, index = impactIndex(result);
        record(size + ' tables match independent FK, consumer and reference counts', schema.entities.length === size && schema.relationships.length === data.edges && !result.blocked &&
            JSON.stringify(data.expected) === JSON.stringify(index.counts), { relationships: schema.relationships.length, counts: index.counts, expected: data.expected, blocked: result.blocked });
        var first = result.findings[index.order[0]], last = result.findings[index.order[index.counts.direct - 1]];
        record(size + ' tables retain deterministic reader order and all target links', (first === null || first === void 0 ? void 0 : first.name) === 'dbo.Reader0' && (last === null || last === void 0 ? void 0 : last.name) === 'dbo.vFees' &&
            ((_a = index.children.get(IMPACT_ROOT)) === null || _a === void 0 ? void 0 : _a.length) === data.expected.direct + data.expected.constraints, [first === null || first === void 0 ? void 0 : first.name, last === null || last === void 0 ? void 0 : last.name]);
    }
}
//# sourceMappingURL=impact-scale.js.map