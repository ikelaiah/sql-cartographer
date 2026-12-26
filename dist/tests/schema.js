"use strict";
/* sql-cartographer v2.1.0 — ERD / schema foundation fixtures.
   DDL parsing across T-SQL, PostgreSQL, DB2, and SQLite: declared keys and
   foreign keys only, composite-key grouping, raw type preservation,
   conservative unresolved references, source spans, deterministic output,
   and the Mermaid erDiagram export.

   After this suite runs, SQL_CARTOGRAPHER_SCHEMA_PASS and SQL_CARTOGRAPHER_SCHEMA_RESULT gate
   the golden suite (tests/tests.ts). */
(function () {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
    var results = [];
    var mermaidPassed = 0, mermaidTotal = 0;
    function record(name, pass, detail) {
        results.push({ name: name, pass: pass, detail: pass ? '' : detail });
    }
    function recordMermaid(name, pass, detail) {
        mermaidTotal++;
        if (pass)
            mermaidPassed++;
        record(name, pass, detail);
    }
    function has(list, value) {
        return (list || []).some(function (v) { return v.toUpperCase() === value.toUpperCase(); });
    }
    function entity(result, id) {
        return result.entities.filter(function (e) { return e.id === id.toUpperCase(); })[0] || null;
    }
    function column(result, id, name) {
        var e = entity(result, id);
        return e && e.columns.filter(function (c) { return c.name.toUpperCase() === name.toUpperCase(); })[0] || null;
    }
    function key(result, id, kind, columns) {
        var e = entity(result, id);
        if (!e)
            return null;
        return e.keys.filter(function (k) {
            return k.kind === kind &&
                k.columns.join('|').toUpperCase() === columns.join('|').toUpperCase();
        })[0] || null;
    }
    function relationship(result, fromId, toId) {
        return result.relationships.filter(function (r) {
            return r.fromId.toUpperCase() === fromId.toUpperCase() &&
                r.toId.toUpperCase() === toId.toUpperCase();
        })[0] || null;
    }
    function spansValid(result) {
        function ok(span) {
            return !!span && span.start >= 0 && span.end > span.start && span.end <= result.text.length;
        }
        return result.entities.every(function (e) {
            return ok(e.span) && e.columns.every(function (c) { return ok(c.span); }) &&
                e.keys.every(function (k) { return ok(k.span); });
        }) && result.relationships.every(function (r) { return ok(r.span); });
    }
    var TSQL = [
        'CREATE TABLE dbo.Student (',
        '  StudentId INT IDENTITY(1,1) PRIMARY KEY,',
        '  Name NVARCHAR(100) NOT NULL,',
        '  MentorId INT NULL,',
        '  CONSTRAINT FK_Student_Mentor FOREIGN KEY (MentorId)',
        '    REFERENCES dbo.Student (StudentId) ON DELETE SET NULL',
        ');',
        'GO',
        'CREATE TABLE dbo.Course (',
        '  CourseId INT PRIMARY KEY,',
        '  Title NVARCHAR(200) NOT NULL',
        ');',
        'CREATE TABLE dbo.Enrollment (',
        '  StudentId INT NOT NULL,',
        '  CourseId INT NOT NULL,',
        '  PRIMARY KEY (StudentId, CourseId),',
        '  FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId),',
        '  FOREIGN KEY (CourseId) REFERENCES dbo.Course (CourseId)',
        ');',
        'ALTER TABLE dbo.Student ADD CONSTRAINT UQ_Student_Name UNIQUE (Name);'
    ].join('\n');
    var PGSQL = [
        'CREATE TABLE public.customer (',
        '  customer_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,',
        '  email text NOT NULL,',
        '  CONSTRAINT uq_customer_email UNIQUE (email)',
        ');',
        'CREATE TABLE public."Order" (',
        '  "Order Id" serial PRIMARY KEY,',
        '  "Customer Id" integer NOT NULL REFERENCES public.customer(customer_id) ON DELETE CASCADE,',
        '  placed_at timestamp with time zone NOT NULL DEFAULT now(),',
        '  total numeric(12,2) GENERATED ALWAYS AS (1) STORED,',
        '  note text',
        ');',
        'CREATE UNIQUE INDEX uq_order_customer ON public."Order" ("Customer Id");'
    ].join('\n');
    var SQLITE = [
        'CREATE TABLE IF NOT EXISTS gadget (',
        '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
        '  label VARCHAR(50) NOT NULL UNIQUE,',
        '  owner_id INTEGER REFERENCES owner(id),',
        '  oddity TYPO_TYPE',
        ');',
        'CREATE TABLE owner (id INTEGER PRIMARY KEY);'
    ].join('\n');
    var DB2 = [
        'CREATE TABLE sales (',
        '  sale_id INTEGER NOT NULL GENERATED ALWAYS AS IDENTITY,',
        '  amount DECIMAL(31,0) NOT NULL,',
        '  region VARCHAR(10),',
        '  PRIMARY KEY (sale_id),',
        '  FOREIGN KEY (region) REFERENCES region(code) ON DELETE SET NULL',
        ');'
    ].join('\n');
    /* ---- T-SQL: declared keys, composite grouping, actions, ALTER ---- */
    try {
        var t = parseSchema(TSQL);
        var enrollment = key(t, 'DBO.ENROLLMENT', 'pk', ['StudentId', 'CourseId']);
        var mentorFk = key(t, 'DBO.STUDENT', 'fk', ['MentorId']);
        var studentPk = key(t, 'DBO.STUDENT', 'pk', ['StudentId']);
        var studentName = key(t, 'DBO.STUDENT', 'unique', ['Name']);
        var selfRel = relationship(t, 'DBO.STUDENT', 'DBO.STUDENT');
        var studentToEnrollment = relationship(t, 'DBO.STUDENT', 'DBO.ENROLLMENT');
        var courseToEnrollment = relationship(t, 'DBO.COURSE', 'DBO.ENROLLMENT');
        record('v2.1.0 T-SQL tables, composite PK, and declared FK relationships', t.stats.tables === 3 && t.stats.views === 0 && t.stats.columns === 7 &&
            t.stats.relationships === 3 && t.stats.unresolved === 0 &&
            !!enrollment && !!studentPk && !!studentName && !!mentorFk &&
            !!selfRel && selfRel.optional === true && selfRel.cardinality === 'one-to-many' &&
            !!studentToEnrollment && studentToEnrollment.optional === false &&
            studentToEnrollment.toColumns.join(',') === 'StudentId' &&
            !!courseToEnrollment && courseToEnrollment.resolution === 'exact' &&
            mentorFk.onDelete === 'SET NULL' &&
            !t.diagnostics.some(function (d) { return d.severity === 'error'; }), { stats: t.stats, diagnostics: t.diagnostics, keys: entity(t, 'DBO.ENROLLMENT') });
        record('v2.1.0 T-SQL identity, NOT NULL, and composite column flags', !!column(t, 'DBO.STUDENT', 'StudentId') && column(t, 'DBO.STUDENT', 'StudentId').identity === true &&
            column(t, 'DBO.STUDENT', 'StudentId').primaryKey === true &&
            column(t, 'DBO.STUDENT', 'StudentId').nullable === false &&
            column(t, 'DBO.STUDENT', 'MentorId').nullable === true &&
            column(t, 'DBO.ENROLLMENT', 'StudentId').primaryKey === true &&
            column(t, 'DBO.ENROLLMENT', 'CourseId').primaryKey === true &&
            column(t, 'DBO.STUDENT', 'Name').type === 'NVARCHAR(100)', entity(t, 'DBO.STUDENT'));
        record('v2.1.0 schema spans stay inside the source DDL', spansValid(t), t);
        record('v2.1.0 DDL parsing is deterministic', JSON.stringify(t) === JSON.stringify(parseSchema(TSQL)), t);
    }
    catch (err) {
        record('v2.1.0 T-SQL tables, composite PK, and declared FK relationships', false, String(err && err.stack || err));
        record('v2.1.0 T-SQL identity, NOT NULL, and composite column flags', false, String(err && err.stack || err));
        record('v2.1.0 schema spans stay inside the source DDL', false, String(err && err.stack || err));
        record('v2.1.0 DDL parsing is deterministic', false, String(err && err.stack || err));
    }
    var filtered = parseSchema('CREATE TABLE P(id INT PRIMARY KEY);' +
        'CREATE TABLE C(pid INT REFERENCES P(id),active INT);' +
        'CREATE UNIQUE INDEX ux ON C(pid) WHERE active=1;');
    record('filtered uniqueness cannot prove a one-to-one relationship', filtered.relationships.length === 1 && !filtered.relationships[0].unique &&
        !filtered.entities[1].columns[0].unique &&
        filtered.diagnostics.some(function (d) { return d.code === 'schema_limited_unique_index'; }), filtered);
    /* ---- PostgreSQL: quoting, serial/identity, generated, unique index ---- */
    try {
        var p = parseSchema(PGSQL);
        var orderRel = relationship(p, 'PUBLIC.CUSTOMER', 'PUBLIC.ORDER');
        record('v2.1.0 PostgreSQL quoted identifiers, serial, and unique-index one-to-one', p.stats.tables === 2 && p.stats.relationships === 1 &&
            !!column(p, 'PUBLIC.ORDER', 'Order Id') &&
            column(p, 'PUBLIC.ORDER', 'Order Id').identity === true &&
            column(p, 'PUBLIC.ORDER', 'Order Id').primaryKey === true &&
            column(p, 'PUBLIC.ORDER', 'Customer Id').type === 'integer' &&
            !!orderRel && orderRel.cardinality === 'one-to-one' && orderRel.optional === false &&
            orderRel.unique === true &&
            orderRel.fromColumns.join(',') === 'customer_id' &&
            orderRel.toColumns.join(',') === 'Customer Id' &&
            !!key(p, 'PUBLIC.ORDER', 'unique', ['Customer Id']), { stats: p.stats, rel: orderRel, entity: entity(p, 'PUBLIC.ORDER') });
        record('v2.1.0 PostgreSQL raw type fidelity and generated columns', column(p, 'PUBLIC.ORDER', 'placed_at').type === 'timestamp with time zone' &&
            column(p, 'PUBLIC.ORDER', 'total').type === 'numeric(12,2)' &&
            column(p, 'PUBLIC.ORDER', 'total').generated === true &&
            column(p, 'PUBLIC.ORDER', 'total').computed === false, entity(p, 'PUBLIC.ORDER'));
    }
    catch (err) {
        record('v2.1.0 PostgreSQL quoted identifiers, serial, and unique-index one-to-one', false, String(err && err.stack || err));
        record('v2.1.0 PostgreSQL raw type fidelity and generated columns', false, String(err && err.stack || err));
    }
    /* ---- SQLite: affinities preserved, inline REFERENCES, AUTOINCREMENT ---- */
    try {
        var s = parseSchema(SQLITE);
        var ownerRel = relationship(s, 'OWNER', 'GADGET');
        record('v2.1.0 SQLite AUTOINCREMENT, inline REFERENCES, and raw affinity text', s.stats.tables === 2 && s.stats.relationships === 1 &&
            column(s, 'GADGET', 'id').identity === true &&
            column(s, 'GADGET', 'label').unique === true &&
            column(s, 'GADGET', 'label').nullable === false &&
            column(s, 'GADGET', 'oddity').type === 'TYPO_TYPE' &&
            !!ownerRel && ownerRel.optional === true &&
            ownerRel.fromColumns.join(',') === 'id' && ownerRel.toColumns.join(',') === 'owner_id', { stats: s.stats, rel: ownerRel, entity: entity(s, 'GADGET') });
    }
    catch (err) {
        record('v2.1.0 SQLite AUTOINCREMENT, inline REFERENCES, and raw affinity text', false, String(err && err.stack || err));
    }
    /* ---- DB2: generated identity, precise types, unresolved target ---- */
    try {
        var d = parseSchema(DB2);
        var sales = entity(d, 'SALES');
        var regionRel = relationship(d, 'EXTERNAL:REGION', 'SALES');
        record('v2.1.0 DB2 identity, DECIMAL precision, and explicit unresolved target', d.stats.tables === 1 && d.stats.unresolved === 1 && d.stats.relationships === 1 &&
            column(d, 'SALES', 'sale_id').identity === true &&
            column(d, 'SALES', 'sale_id').primaryKey === true &&
            column(d, 'SALES', 'amount').type === 'DECIMAL(31,0)' &&
            !!regionRel && regionRel.resolution === 'opaque' &&
            d.diagnostics.some(function (x) { return x.code === 'schema_unresolved_reference'; }) &&
            entity(d, 'SALES').unresolved === false, { stats: d.stats, rel: regionRel, diagnostics: d.diagnostics });
    }
    catch (err) {
        record('v2.1.0 DB2 identity, DECIMAL precision, and explicit unresolved target', false, String(err && err.stack || err));
    }
    /* ---- Views and unknown-column honesty ---- */
    try {
        var v = parseSchema([
            'CREATE VIEW dbo.vActive (Id, Name) AS SELECT Id, Name FROM dbo.Student;',
            'CREATE VIEW dbo.vUnknown AS SELECT 1;'
        ].join('\n'));
        var known = entity(v, 'DBO.VACTIVE'), unknown = entity(v, 'DBO.VUNKNOWN');
        record('v2.1.0 views keep declared columns and report unknown ones', v.stats.tables === 0 && v.stats.views === 2 &&
            !!known && known.kind === 'view' && known.columns.length === 2 && known.keys.length === 0 &&
            !!unknown && unknown.columns.length === 0 &&
            v.diagnostics.some(function (x) { return x.code === 'schema_columns_unknown'; }), { stats: v.stats, diagnostics: v.diagnostics });
    }
    catch (err) {
        record('v2.1.0 views keep declared columns and report unknown ones', false, String(err && err.stack || err));
    }
    /* ---- Conservative resolution: duplicate, anonymous ALTER, ambiguity ---- */
    try {
        var dup = parseSchema([
            'CREATE TABLE a (id INT PRIMARY KEY);',
            'CREATE TABLE a (id INT PRIMARY KEY);',
            'ALTER TABLE ghost ADD COLUMN x INT;'
        ].join('\n'));
        record('v2.1.0 duplicate entities and unknown ALTER targets are reported, not merged', dup.entities.length === 1 &&
            dup.diagnostics.some(function (x) { return x.code === 'schema_duplicate_entity'; }) &&
            dup.diagnostics.some(function (x) { return x.code === 'schema_alter_unknown_table'; }), { entities: dup.entities, diagnostics: dup.diagnostics });
        var ambiguous = parseSchema([
            'CREATE TABLE s1.users (id INT PRIMARY KEY);',
            'CREATE TABLE s2.users (id INT PRIMARY KEY);',
            'CREATE TABLE t (id INT PRIMARY KEY, user_id INT REFERENCES users (id));'
        ].join('\n'));
        record('v2.1.0 ambiguous FK targets are never guessed into an edge', ambiguous.relationships.length === 0 &&
            ambiguous.diagnostics.some(function (x) { return x.code === 'schema_ambiguous_reference'; }), { relationships: ambiguous.relationships, diagnostics: ambiguous.diagnostics });
        var heuristic = parseSchema([
            'CREATE TABLE s1.users (id INT PRIMARY KEY);',
            'CREATE TABLE t (id INT PRIMARY KEY, user_id INT REFERENCES users (id));'
        ].join('\n'));
        var heuristicRel = heuristic.relationships[0];
        record('v2.1.0 unqualified FK targets resolve by name with a labelled warning', !!heuristicRel && heuristicRel.resolution === 'heuristic' &&
            heuristic.diagnostics.some(function (x) { return x.code === 'schema_unresolved_reference'; }), { relationships: heuristic.relationships, diagnostics: heuristic.diagnostics });
        var empty = parseSchema('');
        record('v2.1.0 empty DDL is reported, not treated as a schema', empty.entities.length === 0 && empty.stats.relationships === 0 &&
            empty.diagnostics.some(function (x) { return x.code === 'schema_empty'; }), empty);
    }
    catch (err) {
        record('v2.1.0 duplicate entities and unknown ALTER targets are reported, not merged', false, String(err && err.stack || err));
        record('v2.1.0 ambiguous FK targets are never guessed into an edge', false, String(err && err.stack || err));
        record('v2.1.0 unqualified FK targets resolve by name with a labelled warning', false, String(err && err.stack || err));
        record('v2.1.0 empty DDL is reported, not treated as a schema', false, String(err && err.stack || err));
    }
    /* ---- Bundled DB2 ERD sample: 8 tables, 4 views, 6 relationships ---- */
    try {
        var db2Sample = parseSchema(SQL_CARTOGRAPHER_ERD_SAMPLE_DB2);
        function hasNoRelationships(id) {
            return !db2Sample.relationships.some(function (rel) {
                return rel.fromId === id || rel.toId === id;
            });
        }
        record('v2.1.0 DB2 ERD sample parses 8 tables, 4 views, and 6 relationships', db2Sample.stats.tables === 8 && db2Sample.stats.views === 4 &&
            db2Sample.stats.relationships === 6 && db2Sample.stats.unresolved === 0 &&
            !!entity(db2Sample, 'SALES.AUDIT_LOG') && !!entity(db2Sample, 'SALES.APP_SETTINGS') &&
            hasNoRelationships('SALES.AUDIT_LOG') && hasNoRelationships('SALES.APP_SETTINGS') &&
            !!relationship(db2Sample, 'SALES.EMPLOYEE', 'SALES.ORDERS') &&
            !!key(db2Sample, 'SALES.PRODUCT', 'unique', ['sku']) &&
            !db2Sample.diagnostics.some(function (x) { return x.severity === 'error'; }), { stats: db2Sample.stats, diagnostics: db2Sample.diagnostics });
    }
    catch (err) {
        record('v2.1.0 DB2 ERD sample parses 8 tables, 4 views, and 6 relationships', false, String(err && err.stack || err));
    }
    /* ---- Bulk estate: a generated 300-table chain parses without drops ---- */
    try {
        var bulkLines = [];
        for (var bulkIndex = 1; bulkIndex <= 300; bulkIndex++) {
            bulkLines.push('CREATE TABLE app.t' + bulkIndex + ' (');
            bulkLines.push('  id INT NOT NULL,');
            bulkLines.push('  ref_id INT,');
            bulkLines.push('  CONSTRAINT pk_t' + bulkIndex + ' PRIMARY KEY (id),');
            bulkLines.push('  CONSTRAINT fk_t' + bulkIndex + ' FOREIGN KEY (ref_id) REFERENCES app.t' +
                (bulkIndex === 1 ? 300 : bulkIndex - 1) + ' (id)');
            bulkLines.push(');');
        }
        var bulkResult = parseSchema(bulkLines.join('\n'));
        record('v2.1.0 bulk DDL estate parses without silent drops', bulkResult.stats.tables === 300 && bulkResult.stats.relationships === 300 &&
            bulkResult.stats.columns === 600 && bulkResult.stats.unresolved === 0 &&
            !bulkResult.diagnostics.some(function (x) { return x.severity !== 'info'; }) &&
            spansValid(bulkResult), bulkResult.stats);
    }
    catch (err) {
        record('v2.1.0 bulk DDL estate parses without silent drops', false, String(err && err.stack || err));
    }
    /* ---- v2.2.0 deterministic layout and layout files ---- */
    try {
        var layoutSchema = parseSchema(TSQL);
        var layoutSizes = {};
        layoutSchema.entities.forEach(function (entity) {
            layoutSizes[entity.id] = { w: 260, h: 140 };
        });
        var autoLayout = erdAutoLayout(layoutSchema, layoutSizes);
        var autoLayoutAgain = erdAutoLayout(layoutSchema, layoutSizes);
        record('v2.2.0 auto layout is deterministic and places every entity', JSON.stringify(autoLayout) === JSON.stringify(autoLayoutAgain) &&
            layoutSchema.entities.every(function (entity) {
                return !!autoLayout.positions[entity.id];
            }), autoLayout);
        var overlaps = 0;
        layoutSchema.entities.forEach(function (a) {
            layoutSchema.entities.forEach(function (b) {
                if (a.id >= b.id)
                    return;
                var pa = autoLayout.positions[a.id], pb = autoLayout.positions[b.id];
                var sa = layoutSizes[a.id], sb = layoutSizes[b.id];
                if (pa.x < pb.x + sb.w && pb.x < pa.x + sa.w && pa.y < pb.y + sb.h && pb.y < pa.y + sa.h) {
                    overlaps++;
                }
            });
        });
        var layoutColumnOf = {};
        autoLayout.columns.forEach(function (column, index) {
            column.forEach(function (id) { layoutColumnOf[id] = index; });
        });
        record('v2.2.0 auto layout orders parents before children without overlaps', overlaps === 0 &&
            layoutColumnOf['DBO.STUDENT'] < layoutColumnOf['DBO.ENROLLMENT'] &&
            layoutColumnOf['DBO.COURSE'] < layoutColumnOf['DBO.ENROLLMENT'], { columns: autoLayout.columns, overlaps: overlaps, positions: autoLayout.positions });
        var defaultLayout = erdDefaultLayout(layoutSchema, layoutSizes);
        record('v2.2.0 default layout preserves declaration order', defaultLayout.positions['DBO.STUDENT'].x < defaultLayout.positions['DBO.COURSE'].x &&
            defaultLayout.positions['DBO.STUDENT'].x === defaultLayout.positions['DBO.ENROLLMENT'].x, defaultLayout.positions);
    }
    catch (err) {
        record('v2.2.0 auto layout is deterministic and places every entity', false, String(err && err.stack || err));
        record('v2.2.0 auto layout orders parents before children without overlaps', false, String(err && err.stack || err));
        record('v2.2.0 default layout preserves declaration order', false, String(err && err.stack || err));
    }
    try {
        var viewLayoutSchema = parseSchema(SQL_CARTOGRAPHER_ERD_SAMPLE_DB2);
        var viewLayoutSizes = {};
        viewLayoutSchema.entities.forEach(function (entity) {
            viewLayoutSizes[entity.id] = { w: 260, h: 140 };
        });
        var viewLayout = erdAutoLayout(viewLayoutSchema, viewLayoutSizes);
        var viewColumnOf = {};
        viewLayout.columns.forEach(function (column, index) {
            column.forEach(function (id) { viewColumnOf[id] = index; });
        });
        var orderSummary = entity(viewLayoutSchema, 'SALES.V_ORDER_SUMMARY');
        record('v2.2.0 view bodies declare layout sources and place views downstream', !!orderSummary && !!orderSummary.sources &&
            orderSummary.sources.indexOf('SALES.ORDERS') >= 0 &&
            orderSummary.sources.indexOf('SALES.CUSTOMER') >= 0 &&
            viewColumnOf['SALES.ORDERS'] < viewColumnOf['SALES.V_ORDER_SUMMARY'] &&
            viewColumnOf['SALES.AUDIT_LOG'] < viewColumnOf['SALES.V_AUDIT_RECENT'], { sources: orderSummary && orderSummary.sources, columns: viewLayout.columns });
    }
    catch (err) {
        record('v2.2.0 view bodies declare layout sources and place views downstream', false, String(err && err.stack || err));
    }
    try {
        var layoutSchema2 = parseSchema(TSQL);
        var layoutSizes2 = {};
        layoutSchema2.entities.forEach(function (entity) { layoutSizes2[entity.id] = { w: 260, h: 140 }; });
        var layoutForFile = erdAutoLayout(layoutSchema2, layoutSizes2);
        var fileText = erdLayoutToJSON(layoutSchema2, layoutForFile.positions);
        var parsedFile = erdLayoutFromJSON(fileText);
        var roundTrips = !!parsedFile.file && parsedFile.diagnostics.length === 0 &&
            parsedFile.file.fingerprint === erdLayoutFingerprint(layoutSchema2) &&
            layoutSchema2.entities.every(function (entity) {
                var a = layoutForFile.positions[entity.id], b = parsedFile.file.positions[entity.id];
                return b && a.x === b.x && a.y === b.y;
            });
        record('v2.2.0 layout file round-trips with a schema fingerprint', roundTrips &&
            erdLayoutFingerprint(layoutSchema2) !==
                erdLayoutFingerprint(parseSchema(SQLITE)), parsedFile);
        var badFormat = erdLayoutFromJSON('{"format":"other","version":1,"positions":{}}');
        var badVersion = erdLayoutFromJSON('{"format":"sql-cartographer-erd-layout","version":9,"positions":{}}');
        var badJson = erdLayoutFromJSON('not json');
        record('v2.2.0 layout parser rejects foreign, stale, and malformed files', !badFormat.file && !badVersion.file && !badJson.file &&
            badFormat.diagnostics[0].code === 'erd_layout_format_error' &&
            badVersion.diagnostics[0].code === 'erd_layout_version_error' &&
            badJson.diagnostics[0].code === 'erd_layout_parse_error', { badFormat: badFormat, badVersion: badVersion, badJson: badJson });
    }
    catch (err) {
        record('v2.2.0 layout file round-trips with a schema fingerprint', false, String(err && err.stack || err));
        record('v2.2.0 layout parser rejects foreign, stale, and malformed files', false, String(err && err.stack || err));
    }
    try {
        var bulkLayoutLines = [];
        for (var bulkLayoutIndex = 1; bulkLayoutIndex <= 300; bulkLayoutIndex++) {
            bulkLayoutLines.push('CREATE TABLE app.t' + bulkLayoutIndex + ' (', '  id INT NOT NULL,', '  ref_id INT,', '  CONSTRAINT pk_t' + bulkLayoutIndex + ' PRIMARY KEY (id),', '  CONSTRAINT fk_t' + bulkLayoutIndex + ' FOREIGN KEY (ref_id) REFERENCES app.t' +
                (bulkLayoutIndex === 1 ? 300 : bulkLayoutIndex - 1) + ' (id)', ');');
        }
        var bulkLayoutSchema = parseSchema(bulkLayoutLines.join('\n'));
        var bulkLayoutSizes = {};
        bulkLayoutSchema.entities.forEach(function (entity) { bulkLayoutSizes[entity.id] = { w: 260, h: 140 }; });
        var bulkLayout = erdAutoLayout(bulkLayoutSchema, bulkLayoutSizes);
        var bulkLayoutOverlap = 0;
        var placedIds = Object.keys(bulkLayout.positions);
        for (var p1 = 0; p1 < placedIds.length && bulkLayoutOverlap === 0; p1++) {
            for (var p2 = p1 + 1; p2 < placedIds.length; p2++) {
                var pp1 = bulkLayout.positions[placedIds[p1]], pp2 = bulkLayout.positions[placedIds[p2]];
                if (pp1.x < pp2.x + 260 && pp2.x < pp1.x + 260 && pp1.y < pp2.y + 140 && pp2.y < pp1.y + 140) {
                    bulkLayoutOverlap = 1;
                    break;
                }
            }
        }
        record('v2.2.0 auto layout stays deterministic and overlap-free at 300 tables', placedIds.length === 300 && bulkLayoutOverlap === 0 &&
            bulkLayout.width > 0 && bulkLayout.height > 0, { placed: placedIds.length, overlap: bulkLayoutOverlap, columns: bulkLayout.columns.length });
    }
    catch (err) {
        record('v2.2.0 auto layout stays deterministic and overlap-free at 300 tables', false, String(err && err.stack || err));
    }
    try {
        var orientSchema = parseSchema(SQL_CARTOGRAPHER_ERD_SAMPLE_DB2);
        var orientSizes = {};
        orientSchema.entities.forEach(function (entity) { orientSizes[entity.id] = { w: 260, h: 140 }; });
        var lrLayout = erdAutoLayout(orientSchema, orientSizes, { orientation: 'LR' });
        var tbLayout = erdAutoLayout(orientSchema, orientSizes, { orientation: 'TB' });
        var autoOrient = erdAutoLayout(orientSchema, orientSizes, { orientation: 'auto' });
        record('v2.3.0 LR/TB orientation keeps parent→child order and joins crossings', lrLayout.orientation === 'LR' && tbLayout.orientation === 'TB' &&
            lrLayout.crossings === 0 && tbLayout.crossings === 0 &&
            lrLayout.positions['SALES.DEPARTMENT'].x < lrLayout.positions['SALES.EMPLOYEE'].x &&
            tbLayout.positions['SALES.DEPARTMENT'].y < tbLayout.positions['SALES.EMPLOYEE'].y &&
            (autoOrient.orientation === 'LR' || autoOrient.orientation === 'TB') &&
            JSON.stringify(autoOrient) ===
                JSON.stringify(erdAutoLayout(orientSchema, orientSizes, { orientation: 'auto' })), { lr: lrLayout.crossings, tb: tbLayout.crossings, auto: autoOrient.orientation });
    }
    catch (err) {
        record('v2.3.0 LR/TB orientation keeps parent→child order and joins crossings', false, String(err && err.stack || err));
    }
    try {
        var pinSchema = parseSchema(TSQL);
        var pinSizes = {};
        pinSchema.entities.forEach(function (entity) { pinSizes[entity.id] = { w: 260, h: 140 }; });
        var pinnedPositions = {};
        pinnedPositions['DBO.ENROLLMENT'] = { x: 5000, y: 5000 };
        var pinnedLayout = erdAutoLayout(pinSchema, pinSizes, { orientation: 'LR', pinned: pinnedPositions });
        var pinOverlap = 0;
        var pinIds = Object.keys(pinnedLayout.positions);
        for (var pinA = 0; pinA < pinIds.length && pinOverlap === 0; pinA++) {
            for (var pinB = pinA + 1; pinB < pinIds.length; pinB++) {
                var pA = pinnedLayout.positions[pinIds[pinA]];
                var pB = pinnedLayout.positions[pinIds[pinB]];
                if (pA.x < pB.x + 260 && pB.x < pA.x + 260 && pA.y < pB.y + 140 && pB.y < pA.y + 140) {
                    pinOverlap = 1;
                    break;
                }
            }
        }
        var held = pinnedLayout.positions['DBO.ENROLLMENT'];
        record('v2.3.0 pinned entities hold their exact position without overlaps', !!held && held.x === 5000 && held.y === 5000 && pinOverlap === 0 &&
            pinnedLayout.positions['DBO.STUDENT'].x !== 5000, { held: held, overlap: pinOverlap });
        var unpinnedLayout = erdAutoLayout(pinSchema, pinSizes, { orientation: 'LR' });
        record('v2.3.0 unpinned layout ignores pin state', !!unpinnedLayout.positions['DBO.ENROLLMENT'] &&
            unpinnedLayout.positions['DBO.ENROLLMENT'].x !== 5000, unpinnedLayout.positions['DBO.ENROLLMENT']);
    }
    catch (err) {
        record('v2.3.0 pinned entities hold their exact position without overlaps', false, String(err && err.stack || err));
        record('v2.3.0 unpinned layout ignores pin state', false, String(err && err.stack || err));
    }
    try {
        var densitySchema = parseSchema(SQL_CARTOGRAPHER_ERD_SAMPLE_DB2);
        var densitySizes = {};
        densitySchema.entities.forEach(function (entity) { densitySizes[entity.id] = { w: 260, h: 140 }; });
        var compactLayout = erdAutoLayout(densitySchema, densitySizes, { orientation: 'LR', density: 'compact' });
        var normalLayout = erdAutoLayout(densitySchema, densitySizes, { orientation: 'LR', density: 'normal' });
        var roomyLayout = erdAutoLayout(densitySchema, densitySizes, { orientation: 'LR', density: 'roomy' });
        record('v2.3.0 spacing presets scale deterministically', compactLayout.width < normalLayout.width && normalLayout.width < roomyLayout.width &&
            compactLayout.height < normalLayout.height && normalLayout.height < roomyLayout.height, { compact: [compactLayout.width, compactLayout.height],
            normal: [normalLayout.width, normalLayout.height],
            roomy: [roomyLayout.width, roomyLayout.height] });
        record('v2.3.0 layout reports bands and isolates sourceless entities downstream', !!normalLayout.bands && normalLayout.bands.length >= 1 &&
            normalLayout.columns[normalLayout.columns.length - 1].indexOf('SALES.APP_SETTINGS') >= 0, { bands: normalLayout.bands, columns: normalLayout.columns });
        var chainLines = [];
        for (var chainIndex = 1; chainIndex <= 300; chainIndex++) {
            chainLines.push('CREATE TABLE app.t' + chainIndex + ' (', '  id INT NOT NULL,', '  ref_id INT,', '  CONSTRAINT pk_t' + chainIndex + ' PRIMARY KEY (id),', '  CONSTRAINT fk_t' + chainIndex + ' FOREIGN KEY (ref_id) REFERENCES app.t' +
                (chainIndex === 1 ? 300 : chainIndex - 1) + ' (id)', ');');
        }
        var chainSchema = parseSchema(chainLines.join('\n'));
        var chainSizes = {};
        chainSchema.entities.forEach(function (entity) { chainSizes[entity.id] = { w: 200, h: 104 }; });
        var chainLayout = erdAutoLayout(chainSchema, chainSizes, { orientation: 'LR' });
        var chainBands = chainLayout.bands || [];
        record('v2.3.0 wide chains wrap into multiple deterministic bands', chainBands.length > 1 &&
            chainBands[0].length > 0 && chainBands[chainBands.length - 1].length > 0 &&
            JSON.stringify(chainLayout) === JSON.stringify(erdAutoLayout(chainSchema, chainSizes, { orientation: 'LR' })), { bands: chainBands.length, columns: chainLayout.columns.length });
    }
    catch (err) {
        record('v2.3.0 spacing presets scale deterministically', false, String(err && err.stack || err));
        record('v2.3.0 layout reports bands and isolates sourceless entities downstream', false, String(err && err.stack || err));
        record('v2.3.0 wide chains wrap into multiple deterministic bands', false, String(err && err.stack || err));
    }
    /* ---- Mermaid erDiagram export ---- */
    try {
        var tm = toMermaidER(parseSchema(TSQL));
        recordMermaid('mermaid erDiagram declares entities with PK/FK/UK attributes', tm.indexOf('erDiagram') === 0 &&
            tm.indexOf('DBO_STUDENT {') >= 0 &&
            tm.indexOf('INT StudentId PK') >= 0 &&
            tm.indexOf('INT MentorId FK') >= 0 &&
            /DBO_ENROLLMENT \{\n(\s+.*\n)*?\s+\}/.test(tm) &&
            tm.indexOf('StudentId PK, FK') >= 0 &&
            tm.indexOf('Name UK') >= 0, tm);
        recordMermaid('mermaid relationships encode declared cardinality and optionality', tm.indexOf('DBO_STUDENT o|--o{ DBO_STUDENT : FK_Student_Mentor') >= 0 &&
            tm.indexOf('DBO_STUDENT ||--o{ DBO_ENROLLMENT') >= 0 &&
            tm.indexOf('DBO_COURSE ||--o{ DBO_ENROLLMENT') >= 0, tm);
        recordMermaid('mermaid provenance comments preserve original names and raw types', tm.indexOf('%% entity DBO_STUDENT = "dbo.Student" (table)') >= 0 &&
            tm.indexOf('%% column DBO_STUDENT.Name : NVARCHAR(100)') >= 0 &&
            tm.indexOf('%% relationship DBO_STUDENT -> DBO_ENROLLMENT') >= 0, tm);
        var pg = toMermaidER(parseSchema(PGSQL));
        recordMermaid('mermaid sanitizes identifiers and types, keeping raw text in a comment', pg.indexOf('timestamp_with_time_zone placed_at "timestamp with time zone"') >= 0 &&
            pg.indexOf('Order_Id') >= 0 &&
            pg.indexOf('PUBLIC_CUSTOMER ||--|| PUBLIC_ORDER') >= 0 &&
            pg.indexOf('PUBLIC_ORDER {') >= 0, pg);
        var db2 = toMermaidER(parseSchema(DB2));
        recordMermaid('mermaid exports unresolved targets as explicit external entities', db2.indexOf('EXTERNAL_REGION') >= 0 &&
            /EXTERNAL_REGION o\|--o\{ SALES/.test(db2) &&
            db2.indexOf('%% entity EXTERNAL_REGION = "region"') >= 0, db2);
        var collisions = toMermaidER(parseSchema([
            'CREATE TABLE a.b (id INT PRIMARY KEY);',
            'CREATE TABLE a_b (id INT PRIMARY KEY);'
        ].join('\n')));
        var idLines = collisions.split('\n').filter(function (line) {
            return /\{/.test(line);
        });
        recordMermaid('mermaid entity identifiers are deterministic and collision-free', idLines.length === 2 && idLines[0].trim() !== idLines[1].trim() &&
            idLines[0].trim() === 'A_B {' && idLines[1].trim() === 'A_B_2 {', collisions);
        recordMermaid('mermaid export is deterministic', tm === toMermaidER(parseSchema(TSQL)), tm);
    }
    catch (err) {
        recordMermaid('mermaid erDiagram declares entities with PK/FK/UK attributes', false, String(err && err.stack || err));
        recordMermaid('mermaid relationships encode declared cardinality and optionality', false, String(err && err.stack || err));
        recordMermaid('mermaid provenance comments preserve original names and raw types', false, String(err && err.stack || err));
        recordMermaid('mermaid sanitizes identifiers and types, keeping raw text in a comment', false, String(err && err.stack || err));
        recordMermaid('mermaid exports unresolved targets as explicit external entities', false, String(err && err.stack || err));
        recordMermaid('mermaid entity identifiers are deterministic and collision-free', false, String(err && err.stack || err));
        recordMermaid('mermaid export is deterministic', false, String(err && err.stack || err));
    }
    const parent = 'CREATE TABLE School.dbo.Student (Campus INT, Id INT, PRIMARY KEY(Campus,Id));';
    const child = 'CREATE TABLE School.fees.Invoice (Campus INT, StudentId INT, InvoiceId INT PRIMARY KEY, Previous INT, ' +
        'CONSTRAINT student_a FOREIGN KEY(Campus,StudentId) REFERENCES School.dbo.Student(Campus,Id), ' +
        'CONSTRAINT student_b FOREIGN KEY(Campus,StudentId) REFERENCES School.dbo.Student(Campus,Id), ' +
        'FOREIGN KEY(Previous) REFERENCES School.fees.Invoice(InvoiceId));';
    const isolated = 'CREATE TABLE Archive.dbo.Closed (Id INT);';
    const parsed = parseSchema(parent + child + isolated);
    const original = JSON.stringify(parsed);
    const model = schemaEstate(parsed), overview = indexEstate(model);
    const schemas = overview.groupBy('schema'), dbs = overview.groupBy('database');
    const invoice = 'SCHOOL.FEES.INVOICE', student = 'SCHOOL.DBO.STUDENT';
    record('two equivalent composite FKs share one link and preserve both declarations', overview.confirmed === 2 && overview.declarations === 3 && ((_a = overview.neighbours.get(invoice)) === null || _a === void 0 ? void 0 : _a.size) === 1 &&
        ((_b = model.links[0]) === null || _b === void 0 ? void 0 : _b.from) === invoice && ((_c = model.links[0]) === null || _c === void 0 ? void 0 : _c.to) === student && ((_d = model.links[0]) === null || _d === void 0 ? void 0 : _d.declarations.length) === 2 &&
        ((_e = model.links[0]) === null || _e === void 0 ? void 0 : _e.pairs.join(',')) === 'Campus → Campus,StudentId → Id', model);
    record('the self-FK appears once, an isolate stays separate and one bridge crosses schemas', ((_f = overview.incident.get(invoice)) === null || _f === void 0 ? void 0 : _f.length) === 2 && overview.components === 2 && schemas.bridges === 1 &&
        ((_g = schemas.membership.get(invoice)) === null || _g === void 0 ? void 0 : _g.outgoing) === 1 && ((_h = schemas.membership.get(student)) === null || _h === void 0 ? void 0 : _h.incoming) === 1 &&
        dbs.bridges === 0 && dbs.groups.length === 2 && overview.groupBy('component').bridges === 0, schemas.groups);
    const reordered = indexEstate(schemaEstate(parseSchema(isolated + child + parent)));
    record('grouping and reordering preserve membership, SQL evidence and model outputs', JSON.stringify(reordered.groupBy('component').groups) === JSON.stringify(overview.groupBy('component').groups) &&
        JSON.stringify(parsed) === original);
    const split = indexEstate(schemaEstate(parseSchema(parent + isolated + 'CREATE TABLE School.fees.Invoice(Id INT);')));
    record('removing the only bridge splits the component', split.components === 3);
    const uncertain = indexEstate(schemaEstate(parseSchema('CREATE TABLE dbo.A(Id INT PRIMARY KEY);CREATE TABLE dbo.B(Id INT PRIMARY KEY);' +
        'CREATE TABLE other.B(Id INT PRIMARY KEY);CREATE TABLE X(a INT REFERENCES missing.A(Id),' +
        'b INT REFERENCES B(Id),c INT REFERENCES Missing(Id));')));
    record('name-only, ambiguous and missing targets cannot connect components', uncertain.uncertain === 3 && uncertain.confirmed === 0 && uncertain.members.length === 4 &&
        uncertain.components === 4 && ((_j = uncertain.incident.get('X')) === null || _j === void 0 ? void 0 : _j.some(link => link.issue.includes('Name only'))) &&
        uncertain.incident.get('X').some(link => link.issue === 'Missing definition'));
    const calls = analyseEstate([{ name: 'demo.sql', text: 'CREATE VIEW dbo.V AS SELECT Id FROM dbo.Missing;\n' +
                'CREATE PROC sales.Run AS BEGIN SELECT Id FROM dbo.V; UPDATE dbo.V SET Id=1; EXEC sales.Run; END;' }], { dialect: 'tsql' });
    const deps = indexEstate(dependencyEstate(calls.graph, calls.objects));
    record('read and write are separate links to one neighbour and self calls count once', deps.confirmed === 3 && deps.uncertain === 1 && ((_k = deps.neighbours.get('d2')) === null || _k === void 0 ? void 0 : _k.size) === 1 &&
        ((_l = deps.incident.get('d2')) === null || _l === void 0 ? void 0 : _l.map(l => l.role).join(',')) === 'reads,writes,calls', deps.incident.get('d2'));
    const write = (_m = deps.incident.get('d2').find(link => link.role === 'writes')) === null || _m === void 0 ? void 0 : _m.uses[0];
    record('a write links to its own statement in the actor unit', !!write && calls.objects[1].source.slice(write.start, write.end).startsWith('UPDATE dbo.V'));
    const subset = indexEstate(dependencyEstate(filterDependencyGraph(calls.graph, { reads: false, writes: false }), calls.objects));
    record('only active dependencies determine component membership', subset.components === 2 && subset.confirmed === 1 && subset.uncertain === 0 && calls.graph.edges.length === 4);
    record('drawing budget applies independently to objects and links', !largeDiagram(60, 120) && largeDiagram(61, 0) && largeDiagram(2, 121));
    const spokes = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), name: 'dbo.T' + String(i).padStart(4, '0') }));
    const outward = spokes.slice(1).map(n => ({ from: '0', to: n.id, label: 'reads' }));
    const star = estateNeighbourhood(spokes, [...outward, ...outward.map(e => (Object.assign(Object.assign({}, e), { from: e.to, to: '0' })))]);
    for (const filter of ['reads', '-reads']) {
        const cursor = Object.assign(Object.assign({}, estateCursor('0')), { filter });
        const seen = [];
        let valid = true;
        for (;;) {
            const view = star.project(cursor);
            valid = valid && view.ids.length <= 60 && view.edges.length <= 120 && view.neighbours === 999 &&
                view.links === 999 && view.peers.every(peer => peer.direction === filter);
            seen.push(...view.peers.map(p => p.id));
            if (++cursor.page >= view.pages)
                break;
        }
        record('all 999 spokes exactly once in qualified order ' + filter, valid && seen.join() === spokes.slice(1).map(n => n.id).join());
    }
    const meshNodes = spokes.slice(0, 40);
    const meshEdges = [];
    for (const a of meshNodes)
        for (const b of meshNodes) {
            for (const label of ['reads', 'writes', 'calls'])
                meshEdges.push({ from: a.id, to: b.id, label });
        }
    const mesh = estateNeighbourhood(meshNodes, meshEdges);
    const atZero = mesh.project(estateCursor('0'));
    const rest = mesh.project(Object.assign(Object.assign({}, estateCursor('0')), { page: 1 }));
    const all = [...atZero.edges, ...rest.edges];
    record('dense graph includes each self-link once and keeps pairs on one page', atZero.pages === 2 && atZero.edges.length <= 120 && rest.edges.length <= 120 &&
        all.length === 237 && new Set(all).size === 237 && all.every(i => meshEdges[i].from === '0' || meshEdges[i].to === '0') &&
        !rest.peers.some(p => atZero.peers.some(q => p.id === q.id)));
    const repeated = estateNeighbourhood(spokes.slice(0, 2), Array(241).fill(outward[0]));
    const overflow = [0, 1, 2].map(page => repeated.project(Object.assign(Object.assign({}, estateCursor('0')), { page })));
    record('parallel links have separate identities even when only two objects are visible', overflow.map(p => p.edges.length).join() === '120,120,1' && overflow.every(p => p.links === 241 && p.neighbours === 1) &&
        overflow[2].edges[0] === 240 && overflow[2].scope.includes('240 links omitted'));
    const trailNodes = spokes.slice(0, 100);
    const route = estateNeighbourhood(trailNodes, trailNodes.slice(1).map((n, i) => ({ from: String(i), to: n.id, label: 'calls' })));
    const trail = trailNodes.map((n, i) => ({ id: n.id, via: i ? i - 1 : undefined }));
    const finalSegment = route.project(Object.assign(Object.assign({}, estateCursor('0')), { trail, position: 99, filter: 'calls' }));
    const firstSegment = route.project(Object.assign(Object.assign({}, estateCursor('0')), { trail, position: 0 }));
    record('a long trail moves without losing history or dropping pinned links under a filter', finalSegment.start === 70 && finalSegment.end === 100 && finalSegment.edges.length === 29 &&
        finalSegment.edges[0] === 70 && finalSegment.trailEdges.has(70) && finalSegment.trailIds.has('70') &&
        finalSegment.peers.length === 0 && firstSegment.start === 0 &&
        firstSegment.edges.length === 29 && firstSegment.ids[0] === '0' && trail.length === 100);
    function fkOrder(text) { return estateOrder(schemaEstate(parseSchema(text)), 'references'); }
    const selfFK = fkOrder('CREATE TABLE H(Id INT PRIMARY KEY,ParentId INT REFERENCES H(Id));');
    record('a self-FK closes a one-step path', selfFK.cycles === 1 && selfFK.groups[0].witness.length === 1);
    const pairDDL = ['CREATE TABLE x.A(Id INT PRIMARY KEY, B INT REFERENCES y.B(Id));',
        'CREATE TABLE y.B(Id INT PRIMARY KEY, A INT REFERENCES x.A(Id));'];
    const mutual = fkOrder(pairDDL.join(''));
    const closed = (g) => g.witness.every((e, i, edges) => e.to === edges[(i + 1) % edges.length].from);
    record('confirmed FKs cross schemas and preserve ordered declarations under reversal', mutual.cycles === 1 && closed(mutual.groups[0]) && mutual.groups[0].witness.length === 2 &&
        mutual.groups[0].witness.every((edge, i) => edge.declarations.length === 1 && edge.from ===
            fkOrder(pairDDL.slice().reverse().join('')).groups[0].witness[i].from));
    for (const closing of ['other.A(Id)', 'x.A(Missing)', 'absent.X(Id)']) {
        const incomplete = fkOrder(pairDDL[0] + pairDDL[1].replace('x.A(Id)', closing));
        record('unverified FK cannot close a cycle ' + closing, incomplete.confirmed === 1 && incomplete.unverified === 1 && !incomplete.cycles);
    }
    const procPair = ['CREATE PROC dbo.FirstProc AS EXEC dbo.SecondProc;',
        'CREATE PROC dbo.SecondProc AS EXEC dbo.FirstProc;'];
    function callModel(units) {
        const estate = analyseEstate(units.map(text => ({ name: 'same.sql', text })), { dialect: 'tsql' });
        return dependencyEstate(estate.graph, estate.objects);
    }
    for (const units of [procPair, procPair.slice().reverse()]) {
        const recursion = estateOrder(callModel(units), 'calls');
        const group = recursion.groups[0];
        record('mutual calls have a stable closed path and actor-owned evidence', recursion.cycles === 1 && group.members[0].name === 'dbo.FirstProc' && closed(group) &&
            group.witness[0].from === group.members[0].id && group.witness.length === 2 && group.witness.every(edge => {
            var _a;
            const span = (_a = edge.uses) === null || _a === void 0 ? void 0 : _a[0];
            return !!span && units[Number(edge.from.slice(1)) - 1].slice(span.start, span.end).includes('EXEC ' + edge.target);
        }), recursion);
    }
    for (const units of [['EXEC Script;'], ['CREATE TRIGGER dbo.T ON dbo.A AFTER INSERT AS EXEC dbo.T;'],
        ['CREATE VIEW dbo.V AS SELECT 1;', 'CREATE PROC dbo.P AS EXEC dbo.V;']]) {
        const targets = callModel(units);
        const order = estateOrder(targets, 'calls');
        record('a non-routine name cannot satisfy a call ' + units[0], order.unverified === 1 && !order.confirmed && !order.cycles &&
            targets.links.some(link => link.role === 'calls' && !link.to && link.uses.length === 1));
    }
    const localFunction = callModel(['CREATE FUNCTION dbo.fn() RETURNS INT AS BEGIN RETURN 1; END;',
        'CREATE PROC dbo.Run AS EXEC dbo.fn;']);
    record('a local function remains a call prerequisite', estateOrder(localFunction, 'calls').confirmed === 1 && estateOrder(localFunction, 'calls').groups[0].members[0].name === 'dbo.fn');
    const ambiguousCalls = estateOrder(callModel([...procPair, procPair[1]]), 'calls');
    const mixed = callModel([procPair[0], 'CREATE PROC dbo.SecondProc AS SELECT Id FROM dbo.FirstProc;']);
    record('ambiguous targets, reads and writes do not prove recursion', ambiguousCalls.unverified === 1 && !ambiguousCalls.cycles && !estateOrder(mixed, 'calls').cycles &&
        estateOrder(dependencyEstate(calls.graph, calls.objects), 'calls').cycles === 1);
    const diamond = fkOrder('CREATE TABLE D(Id INT PRIMARY KEY,A INT REFERENCES B(Id),C INT REFERENCES C(Id));' +
        'CREATE TABLE B(Id INT PRIMARY KEY,A INT REFERENCES A(Id));' +
        'CREATE TABLE C(Id INT PRIMARY KEY,A INT REFERENCES A(Id));CREATE TABLE A(Id INT PRIMARY KEY);');
    record('a diamond has no directed cycle and prerequisites precede dependants', !diamond.cycles && diamond.groups[0].members[0].name === 'A' && diamond.groups[3].members[0].name === 'D' &&
        diamond.groups.map(g => g.prerequisites.join()).join('|') === '|0|0|1,2');
    const makeMember = (id) => ({ id: String(id), name: 'M' + id, kind: 'PROCEDURE', parts: ['M' + id] });
    const makeCall = (from, to) => ({ from: String(from), to: String(to), target: 'M' + to,
        role: 'calls', declarations: [] });
    // Compare every three-vertex directed graph against transitive closure,
    // including isolated members, self-loops and overlapping cycles.
    function verifyOrder(mask) {
        const members = [0, 1, 2].map(makeMember), links = [];
        const reach = members.map((_, i) => members.map((__, j) => {
            if (mask & (1 << (3 * i + j))) {
                links.push(makeCall(i, j));
                return true;
            }
            return false;
        }));
        for (let k = 0; k < 3; k++)
            for (let i = 0; i < 3; i++)
                for (let j = 0; j < 3; j++) {
                    reach[i][j] = reach[i][j] || (reach[i][k] && reach[k][j]);
                }
        const { groups } = estateOrder({ members, links }, 'calls');
        const position = members.map(member => groups.findIndex(group => group.members.includes(member)));
        return groups.reduce((n, g) => n + g.members.length, 0) === 3 && position.every((p, i) => p >= 0 &&
            !!groups[p].witness.length === reach[i][i] && position.every((q, j) => (p === q) === (i === j || reach[i][j] && reach[j][i]) && (!reach[i][j] || p >= q))) &&
            groups.every((g, i) => closed(g) && g.witness.every(e => links.includes(e) && position[Number(e.from)] === i) &&
                g.prerequisites.every(p => p < i));
    }
    const mismatch = Array.from({ length: 512 }, (_, mask) => mask).find(mask => !verifyOrder(mask));
    record('all 512 small directed graphs agree with independent reachability', mismatch === undefined, mismatch);
    const longNodes = Array.from({ length: 15000 }, (_, i) => makeMember(i));
    const longEdges = longNodes.slice(1).map((_, i) => makeCall(i, i + 1));
    const linear = estateOrder({ members: longNodes, links: longEdges }, 'calls');
    record('a deep chain remains iterative and ordered', !linear.cycles && linear.groups.length === 15000 &&
        linear.groups.every((g, i) => g.members[0].id === String(14999 - i)));
    const ring = estateOrder({ members: longNodes, links: [...longEdges, makeCall(14999, 0)] }, 'calls');
    record('a cycle beyond the diagram budget retains every witness step', ring.cycles === 1 && ring.groups[0].witness.length === 15000 && closed(ring.groups[0]) && ring.missingSource === 15000);
    var passed = results.filter(function (r) { return r.pass; }).length;
    window.SQL_CARTOGRAPHER_SCHEMA_DETAIL = results;
    window.SQL_CARTOGRAPHER_SCHEMA_RESULT = { passed: passed, total: results.length,
        mermaidPassed: mermaidPassed, mermaidTotal: mermaidTotal };
    window.SQL_CARTOGRAPHER_SCHEMA_PASS = passed === results.length;
})();
//# sourceMappingURL=schema.js.map