"use strict";
// Independent parcel workflow. Name each expected path and the same-name
// objects that must stay out of the assessment.
function runExtendedImpactFixtures(record) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    function select(before, after, dialect) {
        const side = (text) => ({ text, dialect, complete: true, keysComplete: true });
        const job = compareSchemaColumns(side(before), side(after), true);
        let step = job.next();
        while (!step.done)
            step = job.next();
        const review = step.value, items = comparisonChanges(review), schema = parseSchema(before);
        if (review.blocked || items.length !== 1)
            throw new Error('Expected one parcel change for ' + dialect);
        return { schema, review, proposal: comparisonProposal(schema, review, items, items[0], 7) };
    }
    const parcel = (type) => 'CREATE TABLE shipping.Parcel (Id INT NOT NULL, Label ' + type + ');';
    const cases = [
        ['VARCHAR(28)', 'VARCHAR(12)', 'narrow'], ['INT NULL', 'INT NOT NULL', 'nullability'],
        ['DECIMAL(9,2)', 'DECIMAL(9,4)', 'numeric'], ['INT', 'SMALLINT', 'numeric'], ['INT UNIQUE', 'INT', 'key']
    ];
    for (const dialect of ['tsql', 'postgres', 'db2', 'sqlite']) {
        for (const [a, b, operation] of cases) {
            const { proposal } = select(parcel(a), parcel(b), dialect);
            const supported = dialect === 'tsql' || dialect === 'postgres' && operation === 'narrow';
            record(dialect + ' parcel ' + a + ' → ' + b, supported ?
                typeof proposal !== 'string' && proposal.operation === operation && proposal.dialect === dialect :
                typeof proposal === 'string' && proposal.includes(operation === 'narrow' ? dialect === 'sqlite' ? 'does not enforce' : 'string units' : 'T-SQL'), proposal);
        }
    }
    const pg = (n) => 'CREATE TABLE shipping."Parcel" (id INT, "Label" VARCHAR(' + n + ') NULL);';
    const before = pg('10485760'), after = pg('8001');
    const { proposal: target, schema, review } = select(before, after, 'postgres');
    if (typeof target === 'string' || !target.reduction)
        throw new Error('Missing PostgreSQL character reduction');
    const { reduction } = target;
    record('PostgreSQL length boundaries and evidence use characters independently of T-SQL byte limits', reduction.unit === 'characters' && reduction.warning.includes('8002–10485760 characters') &&
        before.slice(reduction.before.start, reduction.before.end) === '10485760' &&
        after.slice(reduction.after.start, reduction.after.end) === '8001' &&
        typeof select(pg('10485761'), after, 'postgres').proposal === 'string' &&
        typeof select(after, before, 'postgres').proposal === 'string' &&
        typeof select(parcel('VARCHAR'), parcel('VARCHAR(1)'), 'postgres').proposal === 'string');
    function investigate(data, change, inputs) {
        const work = analyseImpact(data, change.table.id, change.column, inputs, false, undefined, { dialect: change.dialect });
        let step = work.next();
        while (!step.done)
            step = work.next();
        const result = step.value, index = impactIndex(result), narrowing = narrowingAssessment(change, result);
        const report = buildImpactAssessment(result, index, { operation: change.operation, dialect: change.dialect,
            table: change.table.name, column: change.column, catalogue: false, narrowing });
        return { report, index, narrowing };
    }
    const source = (id, text) => ({ id, text, name: 'private-' + id + '.sql' });
    const reportInput = { id: 9, name: 'private.rdl', reportScope: 'same', text: '<Report Name="Shipping"><DataSources><DataSource Name="Dispatch"><ConnectionProperties>' +
            '<DataProvider>SQL</DataProvider></ConnectionProperties></DataSource></DataSources>' +
            '<DataSets><DataSet Name="Labels"><Query><DataSourceName>Dispatch</DataSourceName>' +
            '<CommandText>SELECT Printed FROM shipping.vLabel</CommandText></Query></DataSet></DataSets></Report>' };
    const update = 'UPDATE SHIPPING."Parcel" SET "Label"=\'parcel-private\' WHERE id=1;';
    const pgResult = investigate(schema, target, [source(0, update), source(1, 'SELECT label FROM shipping."Parcel";'),
        source(2, 'SELECT "Label" FROM shipping.parcel;'), source(3, 'SELECT id FROM shipping."Parcel";'), reportInput]);
    const pgReport = pgResult.report, ref = (_a = pgReport.findings[0]) === null || _a === void 0 ? void 0 : _a.paths[0].references[0];
    record('quoted PostgreSQL spelling binds only the exact writer and withholds SQL Server report assumptions', pgReport.findings.length === 1 && pgReport.findings[0].sourceId === 0 && (ref === null || ref === void 0 ? void 0 : ref.role) === 'Update' &&
        update.slice(ref.span.start, ref.span.end) === '"Label"' && pgReport.gaps.map(g => g.sourceId).sort().join() === '1,2,9' &&
        ((_b = pgReport.narrowing) === null || _b === void 0 ? void 0 : _b.consumerCoverage) === 'partial', pgReport);
    const comparison = comparisonAssessment(review, { confirmed: [], rejected: [] }, 7, { revision: 7, impactRevision: 1,
        changeId: target.changeId, operation: target.operation, narrowing: pgResult.narrowing, counts: pgResult.index.counts });
    record('PostgreSQL character units survive both export formats without literals or byte warnings', [JSON.stringify(pgReport), impactMarkdown(pgReport), JSON.stringify(comparison), comparisonMarkdown(comparison)]
        .every(t => t.includes('characters') && !/bytes|parcel-private|private.rdl|UPDATE SHIPPING/.test(t)));
    const archive = 'CREATE TABLE archive.Parcel (Id INT, Label VARCHAR(28));';
    const shipping = select(parcel('VARCHAR(28)') + archive, parcel('VARCHAR(12)') + archive, 'tsql');
    if (typeof shipping.proposal === 'string')
        throw new Error(shipping.proposal);
    const writer = 'CREATE PROCEDURE shipping.PrintLabel AS BEGIN UPDATE shipping.Parcel SET Label=@private WHERE Id=1; END;';
    const projected = 'CREATE VIEW shipping.vLabel AS SELECT Label AS Printed FROM shipping.Parcel;';
    const filtered = 'CREATE VIEW shipping.vStock AS SELECT Id FROM shipping.Parcel WHERE Label IS NOT NULL;';
    const data = investigate(shipping.schema, shipping.proposal, [
        source(0, writer), source(1, projected), source(2, filtered), source(3, 'SELECT Id FROM shipping.vStock;'),
        source(4, 'SELECT Label FROM archive.Parcel;'), source(5, 'SELECT Id FROM shipping.Parcel;'),
        source(6, 'EXEC(@private);'), reportInput
    ]).report;
    const item = (id) => data.findings.find(f => f.sourceId === id);
    const dataset = data.findings.find(f => f.kind === 'dataset'), wrapper = data.findings.find(f => f.kind === 'report');
    const write = (_c = item(0)) === null || _c === void 0 ? void 0 : _c.paths[0].references[0], mapping = (_d = item(1)) === null || _d === void 0 ? void 0 : _d.paths[0].references[0];
    record('parcel writer, mapped view and predicate have independent roles and exact evidence', data.counts.direct === 3 && (write === null || write === void 0 ? void 0 : write.role) === 'Update' && writer.slice(write.span.start, write.span.end) === 'Label' &&
        (mapping === null || mapping === void 0 ? void 0 : mapping.role) === 'Projection' && ((_e = mapping.output) === null || _e === void 0 ? void 0 : _e.name) === 'Printed' &&
        projected.slice(mapping.output.span.start, mapping.output.span.end) === 'Printed' &&
        ((_f = item(2)) === null || _f === void 0 ? void 0 : _f.paths[0].references[0].role) === 'Filter', data);
    record('only the mapped view reaches the embedded dataset and report with value evidence', data.counts.downstream === 3 && (dataset === null || dataset === void 0 ? void 0 : dataset.paths[0].from) === ((_g = item(1)) === null || _g === void 0 ? void 0 : _g.id) && (dataset === null || dataset === void 0 ? void 0 : dataset.distance) === 2 &&
        dataset.reason.includes('mapped output') && (wrapper === null || wrapper === void 0 ? void 0 : wrapper.paths[0].from) === dataset.id && wrapper.distance === 3 &&
        ((_h = item(3)) === null || _h === void 0 ? void 0 : _h.paths[0].from) === ((_j = item(2)) === null || _j === void 0 ? void 0 : _j.id) && ((_k = item(3)) === null || _k === void 0 ? void 0 : _k.reason.includes('No value mapping')) &&
        !item(4) && !item(5) && !item(6) && data.gaps.length === 1 && data.gaps[0].sourceId === 6 &&
        [JSON.stringify(data), impactMarkdown(data)].every(t => !/@private|private\.rdl|CommandText|CREATE VIEW|SELECT Printed/.test(t)), data);
}
function runSchemaComparisonFixtures(record) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0, _1, _2, _3, _4, _5, _6, _7, _8, _9, _10;
    runExtendedImpactFixtures(record);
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
    const email = 'CREATE TABLE dbo.Student (StudentId INT NOT NULL PRIMARY KEY, Email VARCHAR(100) NULL);';
    const amountDDL = (type) => 'CREATE TABLE dbo.Invoice (Id INT PRIMARY KEY, Amount ' + type + ' NULL);';
    function numericProposal(from, to, profile = 'tsql') {
        const left = amountDDL(from), right = amountDDL(to);
        const review = compare(left, right, true, true, true, profile), items = comparisonChanges(review);
        return items.length ? comparisonProposal(parseSchema(left), review, items, items[0], 4) : 'No verified change';
    }
    function capacities(from, to) {
        const proposal = numericProposal(from, to);
        if (typeof proposal === 'string' || !proposal.numeric)
            throw new Error(from + ' → ' + to + ' missing numeric capacity');
        return proposal.numeric;
    }
    const signedRanges = [
        ['SMALLINT', '-32768', '32767'], ['INT', '-2147483648', '2147483647'],
        ['BIGINT', '-9223372036854775808', '9223372036854775807']
    ];
    record('signed T-SQL capacity changes preserve exact endpoints in both directions', signedRanges.every(([from, min, max], i) => signedRanges.every(([to, low, high], j) => {
        if (i === j)
            return true;
        const n = capacities(from, to);
        return n.family === 'integer' && n.before.minimum === min && n.before.maximum === max &&
            n.after.minimum === low && n.after.maximum === high && n.rangeReduced === (i > j) && !n.scaleReduced &&
            n.attributes.join() === 'Type' && n.before.value === from && n.after.value === to;
    })));
    record('integer alias is equivalent to INT and cannot authorize cross-family or mixed changes', typeof numericProposal('INT', 'INTEGER') === 'string' && capacities('INTEGER', 'SMALLINT').rangeReduced &&
        typeof numericProposal('INT', 'FLOAT') === 'string' && typeof numericProposal('INT', 'DECIMAL(9,0)') === 'string' &&
        typeof numericProposal('INT IDENTITY', 'BIGINT IDENTITY') === 'string' &&
        typeof numericProposal('BIGINT', 'INT DEFAULT 0') === 'string' && typeof numericProposal('BIGINT', 'INT', 'sqlite') === 'string');
    const trade = capacities('DECIMAL(10,2)', 'DECIMAL ( 10 , 4 )');
    record('higher scale reduces whole digits at constant precision', trade.family === 'decimal' &&
        trade.before.wholeDigits === 8 && trade.after.wholeDigits === 6 && trade.after.scale === 4 &&
        trade.rangeReduced && !trade.scaleReduced && trade.attributes.join() === 'Scale' &&
        amountDDL('DECIMAL ( 10 , 4 )').slice(trade.after.span.start, trade.after.span.end) === 'DECIMAL ( 10 , 4 )', trade);
    const fractions = capacities('DECIMAL(10,2)', 'DECIMAL(9,1)');
    record('precision and scale edits are assessed together and rounding can carry', fractions.family === 'decimal' && fractions.attributes.join() === 'Precision,Scale' &&
        fractions.before.wholeDigits === fractions.after.wholeDigits && fractions.scaleReduced && !fractions.rangeReduced &&
        fractions.warning.includes('Rounding'), fractions);
    const both = capacities('NUMERIC(38,10)', 'DECIMAL(6,1)');
    const wider = capacities('DECIMAL(1,0)', 'DECIMAL(38,37)');
    const pureFraction = capacities('NUMERIC(38,0)', 'NUMERIC(38,38)');
    record('decimal boundaries include zero scale, full scale, mixed synonyms and widening', both.rangeReduced && both.scaleReduced && both.attributes.length === 3 && !wider.rangeReduced && !wider.scaleReduced &&
        pureFraction.family === 'decimal' && pureFraction.after.wholeDigits === 0);
    record('invalid or implicit dimensions, changed families and unsupported profiles withhold numeric conclusions', ['DECIMAL', 'DECIMAL(8)', 'DECIMAL(0,0)', 'DECIMAL(39,1)', 'DECIMAL(2,3)', 'DECIMAL(8,-2)',
        'NUMERIC(10,2)', 'FLOAT', 'BIGINT', 'VARCHAR(8)', 'DECIMAL(2,1) DEFAULT 1'].every(type => typeof numericProposal('DECIMAL(10,2)', type) === 'string') &&
        ['postgres', 'db2', 'sqlite'].every(profile => typeof numericProposal('DECIMAL(10,2)', 'DECIMAL(10,3)', profile) === 'string'));
    function lengthCheck(a, b, profile = 'tsql') {
        const review = compare(a, b, true, true, true, profile);
        const items = comparisonChanges(review);
        const item = items.find(i => { var _a, _b; return ((_b = (_a = i.column) === null || _a === void 0 ? void 0 : _a.before) === null || _b === void 0 ? void 0 : _b.name.toUpperCase()) === 'EMAIL'; });
        return item ? comparisonProposal(parseSchema(a), review, items, item, 9) : 'No matching difference';
    }
    const required = email.replace('100) NULL', '100) NOT NULL');
    const tighten = lengthCheck(email, required), relax = lengthCheck(required, email);
    record('explicit T-SQL nullability changes keep both declaration tokens and direction', typeof tighten !== 'string' && typeof relax !== 'string' && tighten.operation === 'nullability' && !tighten.excluded.length &&
        !!tighten.nullability && tighten.nullability.defaultKind === 'absent' && ((_a = relax.nullability) === null || _a === void 0 ? void 0 : _a.after.value) === 'NULL' &&
        email.slice(tighten.nullability.before.span.start, tighten.nullability.before.span.end) === 'NULL' &&
        required.slice(tighten.nullability.after.span.start, tighten.nullability.after.span.end) === 'NOT NULL', tighten);
    const defaultReview = (value) => lengthCheck(email.replace(' NULL);', ' NULL DEFAULT ' + value + ');'), required.replace(' NULL);', ' NULL DEFAULT ' + value + ');'));
    const literal = defaultReview("'NULL'"), explicitNull = defaultReview('NULL');
    record('redacted defaults distinguish a NULL from a string literal', typeof literal !== 'string' && ((_b = literal.nullability) === null || _b === void 0 ? void 0 : _b.defaultKind) === 'non-null literal' &&
        typeof explicitNull !== 'string' && ((_c = explicitNull.nullability) === null || _c === void 0 ? void 0 : _c.defaultKind) === 'NULL' &&
        typeof defaultReview('CURRENT_TIMESTAMP') === 'string');
    record('omission, mixed edits, key columns, identity and other dialects cannot start a nullability check', typeof lengthCheck(email.replace(' NULL);', ');'), required) === 'string' &&
        typeof lengthCheck(email, required.replace('100', '80')) === 'string' &&
        [' UNIQUE', ', UNIQUE (Email)', ', PRIMARY KEY (Email)', ' REFERENCES dbo.Other(Email)'].every(clause => typeof lengthCheck(email.replace(');', clause + ');'), required.replace(');', clause + ');')) === 'string') &&
        typeof lengthCheck(email.replace('VARCHAR(100)', 'INT IDENTITY'), required.replace('VARCHAR(100)', 'INT IDENTITY')) === 'string' &&
        ['postgres', 'db2', 'sqlite'].every(profile => typeof lengthCheck(email, required, profile) === 'string'));
    const small = email.replace('100', '50'), reduced = lengthCheck(email, small);
    record('verified T-SQL narrowing keeps separate byte limits and original token ranges', typeof reduced !== 'string' && reduced.operation === 'narrow' && !!reduced.reduction && !reduced.excluded.length &&
        reduced.reduction.before.value === 100 && reduced.reduction.after.value === 50 &&
        email.slice(reduced.reduction.before.start, reduced.reduction.before.end) === '100' &&
        small.slice(reduced.reduction.after.start, reduced.reduction.after.end) === '50', reduced);
    record('length comparisons are numeric and bounded to explicit VARCHAR declarations', typeof lengthCheck(email, email.replace('100', '9')) !== 'string' &&
        typeof lengthCheck(email.replace('100', '8000'), email.replace('100', '1')) !== 'string' &&
        ['MAX', '8001', '99999999999999999999', '0'].every(v => typeof lengthCheck(email.replace('100', v), small) === 'string') &&
        typeof lengthCheck(email.replace('(100)', ''), small) === 'string' && typeof lengthCheck(small, email) === 'string' &&
        typeof lengthCheck(email, small.replace('50) NULL', '50) NOT NULL')) === 'string' &&
        typeof lengthCheck(email.replace('VARCHAR', 'NVARCHAR'), small.replace('VARCHAR', 'NVARCHAR')) === 'string' &&
        typeof lengthCheck(email + email, small) === 'string');
    const pgLength = lengthCheck(email, small, 'postgres'), db2Length = lengthCheck(email, small, 'db2');
    const sqliteLength = lengthCheck(email, small, 'sqlite');
    const sqliteNull = lengthCheck(email, email.replace('100) NULL', '100) NOT NULL'), 'sqlite');
    record('other dialects cannot inherit SQL Server byte limits', typeof sqliteLength === 'string' && sqliteLength.includes('SQLite does not enforce') &&
        typeof sqliteNull === 'string' && !sqliteNull.includes('VARCHAR') &&
        typeof db2Length === 'string' && db2Length.includes('string units') &&
        typeof pgLength !== 'string' && ((_d = pgLength.reduction) === null || _d === void 0 ? void 0 : _d.unit) === 'characters' && !pgLength.reduction.warning.includes('bytes'));
    const adjacent = lengthCheck(email, email.replace('100', '99'));
    record('one-byte decrease describes a single boundary', typeof adjacent !== 'string' &&
        ((_e = adjacent.reduction) === null || _e === void 0 ? void 0 : _e.warning.includes('requiring 100 bytes')));
    const emailReview = compare(email + archive, small + archive.replace('Fee', 'OtherFee'));
    const rows = comparisonChanges(emailReview);
    const selected = comparisonProposal(parseSchema(email + archive), emailReview, rows, rows.find(i => i.group.name === 'dbo.Student'), 9);
    if (typeof selected === 'string')
        throw new Error(selected);
    const empty = { findings: [], coverage: [], gaps: [] };
    const narrowing = narrowingAssessment(selected, empty);
    const unknown = narrowingAssessment(selected, Object.assign(Object.assign({}, empty), { coverage: [{ sourceId: 0, status: 'Unresolved' }], gaps: [{ sourceId: 0, span: { start: 0, end: 4 }, reason: 'Dynamic SQL' }] }));
    record('unknown SQL remains partial even without any known consumers', (unknown === null || unknown === void 0 ? void 0 : unknown.consumerCoverage) === 'partial');
    const impact = { revision: 9, operation: selected.operation, impactRevision: 1, changeId: selected.changeId,
        counts: impactIndex(empty).counts, narrowing };
    const decisions = { confirmed: [], rejected: [] };
    const oldAmount = amountDDL('DECIMAL(10,2)') + archive;
    const newAmount = amountDDL('DECIMAL(9,1)') + archive.replace('Fee INT', 'Fee BIGINT');
    const numericReview = compare(oldAmount, newAmount);
    const numericItems = comparisonChanges(numericReview);
    const numericTarget = comparisonProposal(parseSchema(oldAmount), numericReview, numericItems, numericItems.find(c => { var _a, _b; return ((_b = (_a = c.column) === null || _a === void 0 ? void 0 : _a.before) === null || _b === void 0 ? void 0 : _b.name) === 'Amount'; }), 12);
    if (typeof numericTarget === 'string')
        throw new Error(numericTarget);
    const numeric = numericAssessment(numericTarget, empty);
    const numericSummary = comparisonAssessment(numericReview, decisions, 12, { revision: 12, impactRevision: 1,
        operation: numericTarget.operation, changeId: numericTarget.changeId, counts: impactIndex(empty).counts, numeric });
    const numericExport = buildImpactAssessment(empty, impactIndex(empty), { operation: 'numeric', dialect: 'tsql',
        table: 'dbo.Invoice', column: 'Amount', catalogue: false, numeric });
    record('numeric review keeps both checked facets, separate unrelated changes and declaration-only coverage', numericSummary.version === 2 && ((_f = numericSummary.impact) === null || _f === void 0 ? void 0 : _f.excludedFacets.length) === 0 &&
        numericSummary.impact.excluded.length === 1 && numericSummary.impact.excluded[0] === (numeric === null || numeric === void 0 ? void 0 : numeric.excluded[0]) &&
        (numeric === null || numeric === void 0 ? void 0 : numeric.attributes.join()) === 'Precision,Scale' && numericExport.version === 2 && numericExport.completion === 'incomplete' &&
        ((_g = numericExport.numeric) === null || _g === void 0 ? void 0 : _g.consumerCoverage) === 'unsupplied' && numericExport.counts.findings === 0 &&
        [impactMarkdown(numericExport), comparisonMarkdown(numericSummary)].every(t => t.includes('Whole digits · 8 → 8') &&
            t.includes('Fractional digits · 2 → 1') && t.includes('Rounding') && !t.includes('CREATE TABLE')), numericSummary);
    const numericSQL = 'UPDATE dbo.Invoice SET Amount=@privateValue WHERE Amount>0; SELECT Amount FROM dbo.Invoice;';
    const job = analyseImpact(parseSchema(oldAmount), 'DBO.INVOICE', 'Amount', [{ name: 'private.sql', id: 0, text: numericSQL }], false);
    let step = job.next();
    while (!step.done)
        step = job.next();
    const bound = step.value;
    const exported = buildImpactAssessment(bound, impactIndex(bound), { operation: 'numeric', dialect: 'tsql',
        table: 'dbo.Invoice', column: 'Amount', catalogue: false, numeric: numericAssessment(numericTarget, bound) });
    record('numeric exports keep multiple roles and evidence without raw statements', ((_h = exported.numeric) === null || _h === void 0 ? void 0 : _h.consumerCoverage) === 'checked' && exported.counts.direct === 2 && exported.findings[0].paths[0].references.length === 2 &&
        exported.findings[0].reason.includes('rounding') && exported.findings[0].reason.includes('Comparison') &&
        exported.findings[1].reason.includes('receiving numeric type') &&
        [impactMarkdown(exported), JSON.stringify(exported)].every(t => !t.includes('private') && !t.includes('UPDATE dbo')), exported);
    const limitReview = numericProposal('BIGINT', 'INT');
    if (typeof limitReview === 'string')
        throw new Error(limitReview);
    const limitsReport = buildImpactAssessment(empty, impactIndex(empty), { operation: 'numeric', dialect: 'tsql',
        table: 'dbo.Invoice', column: 'Amount', catalogue: false, numeric: numericAssessment(limitReview, empty) });
    record('numeric limits survive JSON and Markdown without unsafe integer rounding', [JSON.stringify(limitsReport), impactMarkdown(limitsReport)].every(t => t.includes('-9223372036854775808') &&
        t.includes('9223372036854775807') && t.includes('-2147483648') && t.includes('2147483647')));
    record('widening and mixed numeric risks give writers different guidance', numericWriteReason(wider).includes('increases') && !numericWriteReason(wider).includes('overflow') &&
        numericWriteReason(both).includes('overflow and rounding') && numericWriteReason(trade).includes('overflow'));
    const withSecret = email.replace(' NULL);', " NULL DEFAULT 'private-value');");
    const withSecretAfter = withSecret.replace(' NULL DEFAULT', ' NOT NULL DEFAULT');
    const safeProposal = lengthCheck(withSecret, withSecretAfter);
    if (typeof safeProposal === 'string')
        throw new Error(safeProposal);
    const nullability = nullabilityAssessment(safeProposal, empty);
    const nullSummary = comparisonAssessment(compare(withSecret, withSecretAfter), decisions, 9, { revision: 9,
        operation: 'nullability', impactRevision: 3, changeId: safeProposal.changeId, counts: impactIndex(empty).counts, nullability });
    const nullExport = buildImpactAssessment(empty, impactIndex(empty), { operation: 'nullability', dialect: 'tsql',
        table: 'dbo.Student', column: 'Email', catalogue: false, nullability });
    record('both nullability exports identify the checked change, withhold defaults and keep missing coverage explicit', nullSummary.version === 2 && ((_j = nullSummary.impact) === null || _j === void 0 ? void 0 : _j.excludedFacets.length) === 0 && nullExport.completion === 'incomplete' &&
        ((_k = nullExport.nullability) === null || _k === void 0 ? void 0 : _k.defaultKind) === 'non-null literal' && nullExport.version === 2 &&
        [JSON.stringify(nullSummary), comparisonMarkdown(nullSummary), JSON.stringify(nullExport), impactMarkdown(nullExport)]
            .every(t => t.includes('unsupplied') && t.includes('NOT NULL') && !t.includes('private-value') && !t.includes('CREATE TABLE')));
    const attached = comparisonAssessment(emailReview, decisions, 9, impact);
    const standalone = buildImpactAssessment(empty, impactIndex(empty), { operation: 'narrow', dialect: 'tsql',
        table: 'dbo.Student', column: 'Email', catalogue: false, narrowing });
    record('narrowing checks Length even without consumers and excludes only the other changes', attached.version === 2 && ((_m = (_l = attached.impact) === null || _l === void 0 ? void 0 : _l.narrowing) === null || _m === void 0 ? void 0 : _m.attribute) === 'Length' && !attached.impact.excludedFacets.length &&
        attached.impact.excluded.length === 2 && narrowing.excluded.join() === attached.impact.excluded.join() &&
        !comparisonAssessment(emailReview, decisions, 10, impact).impact && standalone.version === 2 &&
        standalone.completion === 'incomplete' && standalone.counts.findings === 0 && narrowing.consumerCoverage === 'unsupplied' &&
        [impactMarkdown(standalone), comparisonMarkdown(attached)].every(text => text.includes('unsupplied') && text.includes('bytes') && !text.includes('CREATE TABLE')), attached);
    var review = compare(), counts = review.counts;
    record('column changes survive identical diagram fingerprints', schemaFingerprint(parseSchema(before)) === schemaFingerprint(parseSchema(after)) &&
        counts.matched === 2 && counts.retained === 3 && counts.added === 1 && counts.removed === 1 && !counts.gaps, counts);
    function differences(a, b) {
        return compare(a, b).groups.map(function (g) { return g.differences.map(function (d) { return d.verdict; }).join(); }).join('|');
    }
    record('only dbo.Student changes, without an inferred rename', !review.groups[0].differences.length && review.groups[1].name === 'dbo.Student' &&
        differences(before, after) === '|Removed,Added' && differences(after, before) === '|Added,Removed');
    function mapped(a, b, decisions, complete = true) {
        var job = compareSchemaColumns({ text: a, complete: complete, inventory: 'dbo,archive', keysComplete: true }, { text: b, complete: complete, inventory: 'dbo,archive', keysComplete: true }, true, decisions);
        var step = job.next();
        while (!step.done)
            step = job.next();
        return step.value;
    }
    var fee = { from: 'dbo.Student', to: 'dbo.Student', column: 'Fee', replacement: 'Tuition' };
    var confirmed = mapped(before, after, [fee]);
    record('confirmation pairs one column and retains both declarations', confirmed.counts.columnsRenamed === 1 &&
        !confirmed.counts.removed && !confirmed.counts.added && confirmed.groups[1].differences[0].before.name === 'Fee' &&
        confirmed.groups[1].differences[0].after.name === 'Tuition' && confirmed.before.text === before && confirmed.after.text === after);
    var bigger = after.replace('Tuition INT', 'Tuition BIGINT');
    var renamedAndEdited = mapped(before, bigger, [fee]);
    var changedItems = comparisonChanges(renamedAndEdited);
    var proposal = comparisonProposal(parseSchema(before), renamedAndEdited, changedItems, changedItems[0], 7);
    record('impact proposes only the confirmed rename on the original Before declaration', typeof proposal !== 'string' && proposal.operation === 'rename' && proposal.column === 'Fee' && proposal.proposed === 'Tuition' &&
        proposal.excluded.join().includes('Type') && proposal.revision === 7 && before.slice(proposal.declaration.start, proposal.declaration.end) === 'Fee');
    var originalItems = comparisonChanges(review);
    record('a removed name is a drop until confirmed and additions stay disabled', originalItems.every(item => {
        var check = comparisonProposal(parseSchema(before), review, originalItems, item, 1);
        return item.verdict === 'Added' ? typeof check === 'string' : typeof check !== 'string' && check.operation === 'drop';
    }) && typeof comparisonProposal(parseSchema(after), review, originalItems, originalItems[0], 2) === 'string');
    var sensitive = mapped("CREATE TABLE dbo.T ([=cmd] INT DEFAULT 'password-123', [<img>] INT, [C:\\private] INT);", "CREATE TABLE dbo.T ([=cmd] INT DEFAULT 'secret-value', [(link)] INT);", []);
    var safe = comparisonAssessment(sensitive, { confirmed: [], rejected: [] }, 9);
    var formats = [JSON.stringify(safe), comparisonMarkdown(safe)];
    record('both exports redact literal defaults, unsafe labels and raw DDL', safe.changes.length === 4 && formats.every(text => !/password-123|secret-value|=cmd|<img>|private|CREATE TABLE|\(link\)/.test(text) && text.includes('redacted') &&
        safe.changes.every(change => text.includes(change.id))));
    var summary = comparisonAssessment(renamedAndEdited, { confirmed: [fee], rejected: [] }, 7);
    record('comparison export separates before and after ranges and retains decision evidence', summary.version === 1 && summary.decisions.confirmed[0].replacement === 'Tuition' && summary.changes[0].before.columnRange.side === 'Before' &&
        summary.changes[0].after.columnRange.side === 'After' && summary.changes[0].facets[0].after === 'BIGINT');
    record('a manual rename keeps type changes', renamedAndEdited.counts.modified === 1 &&
        renamedAndEdited.counts.columnsRenamed === 1 && renamedAndEdited.groups[1].differences[0].changes[0].attribute === 'Type');
    var competing = after.replace('Tuition INT', 'Tuition INT, Charge INT');
    var choices = renameSources(compare(before, competing).groups);
    record('equal candidates do not pick a winner', choices.length === 1 && choices[0].targets.length === 2 &&
        choices[0].targets.every(t => renameReasons(choices[0], t).length > 0) && !compare(before, competing).counts.columnsRenamed);
    record('reused source, reused target, retained names and incomplete coverage cannot be mapped', !!mapped(before, competing, [fee, Object.assign(Object.assign({}, fee), { replacement: 'Charge' })]).blocked &&
        !!mapped(before.replace('Fee INT', 'Fee INT, Due INT'), after, [fee, Object.assign(Object.assign({}, fee), { column: 'Due' })]).blocked &&
        !!mapped(before, after, [Object.assign(Object.assign({}, fee), { replacement: 'Id' })]).blocked && !!mapped(before, after, [fee], false).blocked);
    var students = { from: 'dbo.Student', to: 'dbo.Pupil' };
    var tuition = Object.assign(Object.assign({}, fee), { to: students.to });
    var pupil = bigger.replace('dbo.Student', 'dbo.Pupil');
    var parentOnly = mapped(before, pupil, [students]), nested = mapped(before, pupil, [students, tuition]);
    var tableItems = comparisonChanges(parentOnly);
    var tableProposal = comparisonProposal(parseSchema(before), parentOnly, tableItems, tableItems.find(i => !i.column), 5);
    record('a table decision hands off the unqualified replacement and excludes children', typeof tableProposal !== 'string' && tableProposal.column === null && tableProposal.proposed === 'Pupil' && tableProposal.excluded.length === 2);
    record('parent pairing opens child review and rejects orphan decisions', parentOnly.counts.tablesRenamed === 1 &&
        parentOnly.counts.removed === 1 && parentOnly.counts.added === 1 && nested.counts.columnsRenamed === 1 &&
        nested.counts.modified === 1 && !nested.counts.tablesAdded && !nested.counts.tablesRemoved && !!mapped(before, pupil, [tuition]).blocked);
    record('no moves, swaps or ambiguous identities', !!mapped(school, archive, [Object.assign(Object.assign({}, students), { to: 'archive.Student' })]).blocked &&
        !!mapped(before, before, [Object.assign(Object.assign({}, fee), { replacement: 'Id' }), Object.assign(Object.assign({}, fee), { column: 'Id', replacement: 'Fee' })]).blocked &&
        !!mapped(school + school, after, [fee]).blocked && !!mapped(school, school.replace('Fee', 'fee'), [Object.assign(Object.assign({}, fee), { replacement: 'fee' })]).blocked);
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
    var parent = 'CREATE TABLE dbo.Student (SchoolId INT, Id INT, PRIMARY KEY (SchoolId, Id), UNIQUE (Id, SchoolId));';
    var link = 'CONSTRAINT FK_Student FOREIGN KEY (SchoolId, StudentId) REFERENCES dbo.Student (SchoolId, Id)';
    var child = 'CREATE TABLE dbo.Fee (SchoolId INT, StudentId INT, ' + link + ');';
    var schoolKeys = parent + child;
    var studentId = Object.assign(Object.assign({}, students), { column: 'Id', replacement: 'PupilId' });
    var movedKeys = schoolKeys.replace(/dbo\.Student/g, 'dbo.Pupil').replace(/\bId\b/g, 'PupilId');
    var mappedKeys = mapped(schoolKeys, movedKeys, [students, studentId]);
    record('parent and column renames carry through ordered keys and incoming references', !mappedKeys.counts.gaps && !mappedKeys.counts.keysModified && !mappedKeys.counts.keysAdded && !mappedKeys.counts.keysRemoved &&
        mappedKeys.counts.columnsRenamed === 1 && mappedKeys.counts.tablesRenamed === 1, mappedKeys.counts);
    var changedFK = mapped(schoolKeys, movedKeys.replace('PupilId));', 'PupilId) ON UPDATE CASCADE);'), [students, studentId]);
    var foreignEdit = changedFK.groups[0].keyDifferences[0];
    record('an independent action remains visible with the original names on both sides', changedFK.counts.keysModified === 1 && foreignEdit.detail === 'ON UPDATE' &&
        foreignEdit.before[0].target === 'dbo.Student' && foreignEdit.before[0].remote[1] === 'Id' &&
        foreignEdit.after[0].target === 'dbo.Pupil' && foreignEdit.after[0].remote[1] === 'PupilId', changedFK.counts);
    var movedFee = mapped(school, 'CREATE TABLE dbo.Student (Tuition INT, Id INT PRIMARY KEY);', [fee]);
    record('reordered renamed columns stay in the shared rank calculation', movedFee.counts.columnsRenamed === 1 &&
        movedFee.counts.modified === 2 && !movedFee.counts.shifted && movedFee.groups[0].differences.some(d => d.verdict === 'Renamed' && d.changes[0].attribute === 'Order'));
    var manual = renameSources(compare(before, bigger).groups)[0];
    record('manual choices use no positional match alone and do not cross scopes', !renameReasons(manual, manual.targets[0]).length &&
        !renameSources(mapped(school, archive, []).groups).length && !renameSources(compare(before, after, false, true).groups).length);
    var swapped = schoolKeys.replace('REFERENCES dbo.Student (SchoolId, Id)', 'REFERENCES dbo.Student (Id, SchoolId)');
    var paired = compare(schoolKeys, swapped);
    record('compare a composite reference in declaration order', paired.counts.matched === 2 &&
        !paired.counts.gaps && ((_p = (_o = paired.groups[0].keyDifferences) === null || _o === void 0 ? void 0 : _o[0]) === null || _p === void 0 ? void 0 : _p.verdict) === 'Modified', paired.counts);
    var ix = 'CREATE UNIQUE INDEX IX_Fee ON dbo.Fee (SchoolId, StudentId DESC);';
    var indexed = compare(schoolKeys + ix, schoolKeys + ix.replace('DESC', 'ASC'));
    record('index direction preserves unique index origin', !indexed.blocked &&
        ((_r = (_q = indexed.groups[0].keyDifferences) === null || _q === void 0 ? void 0 : _q[0]) === null || _r === void 0 ? void 0 : _r.before[0].kind) === 'Index', indexed.blocked);
    function keys(a, b, profile = 'tsql', left = true, right = true) {
        var job = compareSchemaColumns({ text: a, complete: true, dialect: profile, keysComplete: left }, { text: b, complete: true, dialect: profile, keysComplete: right }, true);
        var step = job.next();
        while (!step.done)
            step = job.next();
        return step.value;
    }
    const pkDDL = 'CREATE TABLE dbo.Parent (Id INT NOT NULL PRIMARY KEY);';
    const fkDDL = ', CONSTRAINT FK_Child FOREIGN KEY (Pid) REFERENCES dbo.Parent(Id)';
    const uqDDL = ', CONSTRAINT UQ_Pid UNIQUE (Pid)';
    const keyDDL = pkDDL + 'CREATE TABLE dbo.Child (Pid INT NOT NULL, Code INT NOT NULL' + fkDDL + uqDDL + ');';
    const exactSQL = 'SELECT p.Id FROM dbo.Parent p LEFT JOIN dbo.Child c ON c.Pid=p.Id;';
    function selectedKey(review, owner) {
        const items = comparisonChanges(review);
        const item = items.find(c => c.key && (!owner || c.group.name === owner));
        return item ? comparisonProposal(parseSchema(review.before.text), review, items, item, 9) : 'No key change';
    }
    function investigateKey(a, b, sql = exactSQL, owner) {
        var _a;
        const review = keys(a, b), proposal = selectedKey(review, owner);
        if (typeof proposal === 'string' || !proposal.key)
            throw new Error('Missing key assessment · ' + JSON.stringify(proposal));
        const schema = parseSchema(a), snapshot = JSON.stringify(schema);
        const check = analyseImpact(schema, proposal.table.id, null, sql ? [{ name: 'private.sql', id: 0, text: sql }] : [], false, undefined, { dialect: 'tsql', key: proposal.key });
        let step = check.next();
        while (!step.done)
            step = check.next();
        const result = step.value;
        if (result.blocked || snapshot !== JSON.stringify(schema))
            throw new Error(result.blocked || 'Schema mutated');
        const key = keyAssessment(proposal, result);
        const report = buildImpactAssessment(result, impactIndex(result), { operation: 'key', table: proposal.table.name,
            column: null, dialect: 'tsql', catalogue: false, key });
        return { review, proposal, key, report, join: (_a = report.findings.find(f => f.joinKey)) === null || _a === void 0 ? void 0 : _a.joinKey };
    }
    const noUnique = keyDDL.replace(uqDDL, '');
    const immutableSchema = parseSchema(keyDDL);
    const selections = [{ entityId: 'DBO.PARENT', column: 'Id' }, { entityId: 'DBO.CHILD', column: 'Code' }];
    const options = { dialect: 'tsql', comments: true, distinct: false, rowLimit: 0, onlyUsed: false, sorts: [], aggregates: {} };
    const builder = queryBuildPlan({ result: immutableSchema, selections });
    const saved = queryStateBuild(immutableSchema, { selections, options, manual: [], cross: [], excluded: [], joinTypes: {}, pathChoices: {} });
    const originalSQL = queryPlanSQL(builder, options), originalFile = queryStateToJSON(saved);
    const immutableReview = keys(keyDDL, noUnique);
    const changes = comparisonChanges(immutableReview);
    const checkKey = comparisonProposal(immutableSchema, immutableReview, changes, changes[0], 1);
    if (typeof checkKey === 'string')
        throw new Error(checkKey);
    const inspect = analyseImpact(immutableSchema, checkKey.table.id, null, [{ name: 'query', text: exactSQL, id: 0 }], false, undefined, { key: checkKey.key });
    let checked = inspect.next();
    while (!checked.done)
        checked = inspect.next();
    record('key investigation leaves builder SQL, saved query and schema fingerprint unchanged', checked.value.findings.some(f => f.joinKey) && originalSQL.includes('JOIN') && originalSQL === queryPlanSQL(builder, options) &&
        originalFile === queryStateToJSON(saved) && saved.fingerprint === schemaFingerprint(immutableSchema));
    const lostKey = investigateKey(keyDDL, noUnique);
    record('lost upper bound is independent of the surviving relationship', lostKey.key.state === 'lost' &&
        ((_s = lostKey.join) === null || _s === void 0 ? void 0 : _s.bound) === 'lost' && lostKey.join.relationship === 'preserved' && lostKey.report.counts.constraints === 1 &&
        lostKey.report.version === 2 && !!lostKey.join.before.unique && !lostKey.join.after.unique &&
        lostKey.join.boundOn === 'dbo.Child' && lostKey.join.requiredOn === 'dbo.Parent' &&
        exactSQL.slice(lostKey.join.equalities[0].start, lostKey.join.equalities[0].end) === 'ON c.Pid=p.Id', lostKey.report);
    const alt = 'CREATE UNIQUE INDEX IX_Backup ON dbo.Child (Pid);';
    const protectedKey = investigateKey(keyDDL + alt, noUnique + alt);
    record('surviving unique index preserves evidence and has an exact After range', protectedKey.key.state === 'preserved' &&
        ((_t = protectedKey.join) === null || _t === void 0 ? void 0 : _t.bound) === 'preserved' && ((_u = protectedKey.key.support.after) === null || _u === void 0 ? void 0 : _u.name) === 'IX_Backup' &&
        (noUnique + alt).slice(protectedKey.join.after.unique.start, protectedKey.join.after.unique.end).startsWith('CREATE UNIQUE INDEX'));
    const noFK = keyDDL.replace(fkDDL, '');
    const fkLoss = investigateKey(keyDDL, noFK);
    const fkAction = investigateKey(keyDDL, keyDDL.replace(fkDDL, fkDDL + ' ON DELETE CASCADE ON UPDATE NO ACTION'));
    record('relationship loss, explicit actions and FK addition keep independent match evidence', ((_v = fkLoss.join) === null || _v === void 0 ? void 0 : _v.bound) === 'preserved' && fkLoss.join.relationship === 'lost' &&
        ((_w = fkAction.join) === null || _w === void 0 ? void 0 : _w.relationship) === 'preserved' && ((_x = fkAction.key.after) === null || _x === void 0 ? void 0 : _x.onDelete) === 'CASCADE' && fkAction.key.after.onUpdate === 'NO ACTION' &&
        ((_y = investigateKey(noFK, keyDDL).join) === null || _y === void 0 ? void 0 : _y.relationship) === 'gained' && ((_z = investigateKey(noUnique, keyDDL).join) === null || _z === void 0 ? void 0 : _z.bound) === 'gained');
    const impliedKey = keyDDL.replace('dbo.Parent(Id)', 'dbo.Parent');
    record('implicit reference resolves only through the declared primary key', ((_0 = investigateKey(impliedKey, noFK).key.before) === null || _0 === void 0 ? void 0 : _0.implicit) && ((_1 = investigateKey(impliedKey, noFK).join) === null || _1 === void 0 ? void 0 : _1.relationship) === 'lost' &&
        typeof selectedKey(keys(impliedKey.replace('PRIMARY KEY', ''), noFK.replace('PRIMARY KEY', ''))) === 'string');
    const nullableKey = investigateKey(keyDDL.replace('Pid INT NOT NULL', 'Pid INT NULL'), noFK.replace('Pid INT NOT NULL', 'Pid INT NULL'));
    record('nullable join columns and unrelated table reads cannot establish join guarantees', !nullableKey.join && nullableKey.key.lines.join().includes('nullable') && nullableKey.report.completion === 'incomplete' &&
        nullableKey.report.coverage[0].status === 'Partial' &&
        !investigateKey(keyDDL, noUnique, 'SELECT Code FROM dbo.Child;').join);
    record('unconfirmed, repeated, mixed and out-of-profile key changes abstain', [keys(keyDDL, noUnique, 'tsql', false), keys(keyDDL, noUnique, 'tsql', true, false),
        keys(keyDDL, noUnique.replace('Code INT', 'Code BIGINT')), keys(keyDDL, noUnique, 'sqlite'),
        keys(keyDDL.replace(uqDDL, ', UNIQUE(Pid), UNIQUE(Pid)'), noUnique)].every(r => typeof selectedKey(r) === 'string'));
    const tupleKey = keyDDL.replace('Id INT NOT NULL PRIMARY KEY', 'Id INT NOT NULL, Region INT NOT NULL, PRIMARY KEY(Id,Region)')
        .replace('(Pid) REFERENCES dbo.Parent(Id)', '(Pid,Code) REFERENCES dbo.Parent(Id,Region)').replace('UNIQUE (Pid)', 'UNIQUE (Pid,Code)');
    const tupleNext = tupleKey.replace('UNIQUE (Pid,Code)', 'UNIQUE (Code,Pid)');
    const tupleSQL = exactSQL.replace('p.Id FROM', 'p.Id,p.Region FROM').replace('c.Pid=p.Id', 'p.Region=c.Code AND c.Pid=p.Id');
    const permuted = investigateKey(tupleKey, tupleNext, tupleSQL);
    record('key permutation and reversed predicate order preserve both proofs while a partial equality cannot', ((_2 = permuted.join) === null || _2 === void 0 ? void 0 : _2.bound) === 'preserved' && permuted.join.relationship === 'preserved' &&
        !investigateKey(tupleKey, tupleNext, exactSQL).join &&
        permuted.report.findings.some(f => { var _a; return ((_a = f.keyPairs) === null || _a === void 0 ? void 0 : _a[1].local) === 'dbo.Child.Code' && f.keyPairs[1].referenced === 'dbo.Parent.Region'; }));
    const swappedKey = tupleKey.replace('FOREIGN KEY (Pid,Code)', 'FOREIGN KEY (Code,Pid)');
    record('changed composite FK pairs lose original relationship evidence without losing uniqueness', ((_3 = investigateKey(tupleKey, swappedKey, tupleSQL).join) === null || _3 === void 0 ? void 0 : _3.relationship) === 'lost' &&
        !investigateKey(tupleKey, swappedKey, exactSQL).join);
    const self = 'CREATE TABLE dbo.Tree (Id INT NOT NULL PRIMARY KEY, Pid INT NOT NULL, FOREIGN KEY(Pid) REFERENCES dbo.Tree(Id));';
    const selfReview = investigateKey(self, self.replace('Tree(Id)', 'Tree(Id) ON UPDATE NO ACTION'), '');
    record('self reference counts once and declaration-only coverage stays unknown', selfReview.report.counts.constraints === 1 && selfReview.report.counts.references === 2 &&
        selfReview.key.consumerCoverage === 'unsupplied' && selfReview.report.completion === 'incomplete');
    const parentLoss = investigateKey(pkDDL, pkDDL.replace(' PRIMARY KEY', ''), '');
    record('primary key removal records lost evidence without inventing duplicates', parentLoss.key.state === 'lost' &&
        parentLoss.key.warning.includes('No rows') && !parentLoss.report.counts.findings);
    const altConstraint = ', CONSTRAINT Smaller UNIQUE (Pid)';
    const compositeUnique = ', CONSTRAINT UQ_Pid UNIQUE (Pid,Code)';
    const protectedTuple = investigateKey(tupleKey.replace(compositeUnique, compositeUnique + altConstraint), tupleKey.replace(compositeUnique, altConstraint), tupleSQL);
    record('an unchanged unique subset still caps the complete composite join', ((_4 = protectedTuple.join) === null || _4 === void 0 ? void 0 : _4.bound) === 'preserved' && ((_5 = protectedTuple.key.support.after) === null || _5 === void 0 ? void 0 : _5.name) === 'Smaller' &&
        protectedTuple.key.support.after.kind === 'Unique constraint');
    const missingTarget = investigateKey(keyDDL, keyDDL.replace(' PRIMARY KEY', ''), '', 'dbo.Parent');
    record('an inbound foreign key without its target key remains unresolved', missingTarget.report.counts.constraints === 1 && missingTarget.report.counts.unknown === 1 &&
        missingTarget.report.gaps[0].reason === 'Unverified constraint' && missingTarget.report.completion === 'incomplete');
    const changedPartner = investigateKey(keyDDL, noUnique.replace('Id INT NOT NULL PRIMARY', 'Id BIGINT NOT NULL PRIMARY'));
    record('another edit on the join partner prevents a combined conclusion', !changedPartner.join && changedPartner.key.excluded.length === 1 && changedPartner.report.completion === 'incomplete');
    const sensitiveKey = investigateKey(keyDDL.replace('UQ_Pid', 'Secret'), noUnique);
    record('key reports omit sensitive names and raw source text', [JSON.stringify(sensitiveKey.report), impactMarkdown(sensitiveKey.report)].every(t => !t.includes('Secret') && !t.includes('CREATE TABLE')));
    const changedAction = investigateKey(keyDDL, keyDDL.replace('dbo.Parent(Id)', 'dbo.Parent(Id) ON UPDATE CASCADE'));
    record('action evidence keeps the original and replacement ranges separately', ((_6 = changedAction.key.before) === null || _6 === void 0 ? void 0 : _6.onUpdate) === undefined && ((_7 = changedAction.key.after) === null || _7 === void 0 ? void 0 : _7.onUpdate) === 'CASCADE' &&
        changedAction.key.state === 'preserved' && impactMarkdown(changedAction.report).includes('ON UPDATE CASCADE'));
    const keySummary = { revision: 9, changeId: lostKey.proposal.changeId, operation: lostKey.proposal.operation,
        impactRevision: 1, counts: lostKey.report.counts, key: lostKey.key };
    const checkedKeys = comparisonAssessment(lostKey.review, decisions, 9, keySummary);
    record('key evidence exports exclude SQL and expire with the comparison revision', checkedKeys.version === 2 &&
        ((_9 = (_8 = checkedKeys.impact) === null || _8 === void 0 ? void 0 : _8.key) === null || _9 === void 0 ? void 0 : _9.state) === 'lost' && !comparisonAssessment(lostKey.review, decisions, 10, keySummary).impact &&
        [impactMarkdown(lostKey.report), comparisonMarkdown(checkedKeys), JSON.stringify(lostKey.report)].every(text => text.includes('Uniqueness evidence lost') && !text.includes('SELECT p.') && !text.includes('private.sql') && !text.includes('CREATE TABLE')));
    var renamed = keys(schoolKeys, schoolKeys.replace('FK_Student', 'FK_Enrolled'));
    record('one name-only edit with no added or removed keys', renamed.counts.keysRenamed === 1 &&
        !renamed.counts.keysAdded && !renamed.counts.keysRemoved && !renamed.counts.keysModified);
    var actions = keys(schoolKeys, schoolKeys.replace(link, link + ' ON DELETE SET NULL ON UPDATE CASCADE'));
    record('action changes stay on a single constraint', actions.counts.keysModified === 1 &&
        actions.groups[0].keyDifferences[0].detail === 'ON DELETE, ON UPDATE');
    var anonymous = schoolKeys.replace('CONSTRAINT FK_Student ', '');
    var implied = anonymous.replace('REFERENCES dbo.Student (SchoolId, Id)', 'REFERENCES dbo.Student');
    record('an omitted tuple resolves through a single primary key', !keys(implied, anonymous).counts.keysModified &&
        !keys(implied, anonymous).counts.gaps && keys(implied, swapped.replace('CONSTRAINT FK_Student ', '')).counts.keysModified === 1);
    var duplicate = anonymous.replace('Student (SchoolId, Id));', 'Student (SchoolId, Id), ' + link.replace('CONSTRAINT FK_Student ', '') + ');');
    var repeated = keys(duplicate, anonymous);
    var repeatedKeys = (_10 = repeated.groups[0].keyDifferences[0]) === null || _10 === void 0 ? void 0 : _10.before;
    record('grouped duplicate FKs retain both spans and one change in count', repeated.counts.keysRemoved === 1 &&
        (repeatedKeys === null || repeatedKeys === void 0 ? void 0 : repeatedKeys.length) === 2 && repeatedKeys[0].span.start !== repeatedKeys[1].span.start &&
        !keys(duplicate, duplicate).groups[0].keyDifferences.length, repeated.counts);
    var parallel = schoolKeys.replace(link, link + ', ' + link.replace('FK_Student', 'FK_Other'));
    record('named parallel references keep independent evidence', keys(parallel, parallel.replace('FK_Other', 'FK_Next')).counts.keysRenamed === 1);
    var deferred = schoolKeys.replace(link, link + ' DEFERRABLE INITIALLY DEFERRED');
    record('deferral follows dialect and initial mode', keys(deferred, deferred.replace('DEFERRED', 'IMMEDIATE'), 'postgres').counts.keysModified === 1 &&
        keys(schoolKeys, deferred).counts.gaps === 1);
    var cycle = 'CREATE TABLE dbo.A (Id INT PRIMARY KEY, BId INT REFERENCES dbo.B);' +
        'CREATE TABLE dbo.B (Id INT PRIMARY KEY, AId INT REFERENCES dbo.A);';
    record('forward and cyclic references use the same declared inventory', !keys(cycle, cycle).counts.gaps &&
        keys(cycle, cycle.replace('REFERENCES dbo.A', 'REFERENCES dbo.A ON UPDATE CASCADE')).counts.keysModified === 1);
    for (const faulty of [child, schoolKeys.replace(link, link + ' ON UPDATE INVALID'),
        schoolKeys.replace('StudentId) REFERENCES', 'Missing) REFERENCES'), schoolKeys.replace('SchoolId, Id));', 'SchoolId, Missing));'),
        schoolKeys.replace('REFERENCES dbo.Student', 'REFERENCES Student')]) {
        var unresolved = keys(schoolKeys, faulty);
        record('uncertain endpoint or action withholds the verdict ' + faulty.slice(-48), unresolved.counts.gaps > 0 &&
            !unresolved.counts.keysRemoved && !unresolved.counts.keysModified, unresolved.counts);
    }
    var orderedKeys = keys(parent, parent.replace('UNIQUE (Id, SchoolId)', 'UNIQUE (SchoolId, Id)'));
    record('tuple order changes without changing column ordinals', orderedKeys.counts.keysModified === 1 && !orderedKeys.counts.modified);
    var inline = 'CREATE TABLE dbo.T (A INT CONSTRAINT PK_T PRIMARY KEY, B INT UNIQUE);';
    var separate = 'CREATE TABLE dbo.T (A INT, B INT, CONSTRAINT PK_T PRIMARY KEY (A), UNIQUE (B));';
    record('inline and table declarations share definitions while retaining origin', !keys(inline, separate).groups[0].keyDifferences.length && keys(inline, separate).before.tables.get('DBO.T').keys[0].origin === 'inline');
    var uniqueIndex = 'CREATE UNIQUE INDEX IX_T ON dbo.T (B);';
    var withIndex = inline.replace('B INT UNIQUE', 'B INT') + uniqueIndex;
    var replacementKey = keys(inline, withIndex);
    var noColumns = keys(inline, 'CREATE TABLE dbo.T (PRIMARY KEY (A));');
    record('a constraints-only table cannot establish missing columns', noColumns.counts.gaps === 1 &&
        !noColumns.counts.removed && !noColumns.counts.keysRemoved);
    var sqliteIndex = 'CREATE TABLE main.Fee (Amount INT); CREATE INDEX main.IX_Fee ON Fee (Amount DESC);';
    record('SQLite resolves the schema on the index name', keys(sqliteIndex, sqliteIndex.replace('DESC', 'ASC'), 'sqlite').counts.keysModified === 1);
    var checkedInline = inline.replace('B INT UNIQUE', 'B INT CONSTRAINT CK_B CHECK (B > 0) UNIQUE');
    record('an unrelated check cannot hide a later key', !keys(inline, checkedInline).counts.keysRemoved &&
        keys(inline, checkedInline).counts.gaps === 1);
    var reversedOrder = keys(schoolKeys + ix, schoolKeys + ix.replace('SchoolId, StudentId DESC', 'StudentId DESC, SchoolId'));
    record('index ordering and uniqueness are captured independently', reversedOrder.groups[0].keyDifferences[0].detail.includes('Ordered columns') &&
        keys(schoolKeys + ix, schoolKeys + ix.replace('UNIQUE ', '')).groups[0].keyDifferences[0].detail === 'Uniqueness');
    var renamedTwice = parallel.replace('FK_Student', 'FK_First').replace('FK_Other', 'FK_Second');
    record('ambiguous repeated names never become arbitrary renames', keys(parallel, renamedTwice).counts.gaps === 1 &&
        !keys(parallel, renamedTwice).counts.keysRenamed);
    record('a changed primary tuple counts once', keys(parent, parent.replace('PRIMARY KEY (SchoolId, Id)', 'PRIMARY KEY (Id, SchoolId)')).counts.keysModified === 1);
    record('a unique index cannot become a UNIQUE constraint', replacementKey.counts.keysAdded === 1 &&
        replacementKey.counts.keysRemoved === 1 && !replacementKey.counts.keysModified);
    record('key coverage is directional and independent of columns', keys(inline, withIndex, 'tsql', false, true).counts.keysRemoved === 1 &&
        keys(inline, withIndex, 'tsql', false, true).counts.keysAdded === 0 && keys(withIndex, inline, 'tsql', true, false).counts.gaps === 1);
    for (const clause of ['(B) WHERE B IS NOT NULL', '(B) INCLUDE (A)', '(lower(B))', '(B) WITH (FILLFACTOR=75)']) {
        var limited = keys(withIndex, withIndex.replace('(B)', clause));
        record('unsupported index is evidence only ' + clause, limited.counts.gaps === 1 && !limited.counts.keysModified &&
            !limited.counts.keysRemoved && !!limited.groups[0].keyDifferences[0].after[0].issue, limited.counts);
    }
    record('index owner and boundaries must be known', !!keys(inline, inline + ix).blocked &&
        !!keys(inline, withIndex.replace('(B);', '(B) DROP TABLE dbo.T;')).blocked);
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