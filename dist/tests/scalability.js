"use strict";
/* v2.0.0 deterministic scale and realistic-corpus invariants. Timing is
   deliberately excluded: the repeatable benchmark command owns performance
   numbers, while this suite catches truncation, nondeterminism, and runaway
   graph construction in the normal correctness gate. */
(function () {
    var _a, _b, _c, _d, _e;
    var results = [];
    function record(name, pass, detail) {
        results.push({ name: name, pass: pass, detail: detail });
    }
    function stressSql(size) {
        var filler = new Array(size + 1).join(' ');
        return 'SELECT 1;\n' + filler;
    }
    function checkAnalysis(sql) {
        var first = analyse(sql, { dialect: 'sqlite', mode: 'auto', group: false, sources: true });
        var second = analyse(sql, { dialect: 'sqlite', mode: 'auto', group: false, sources: true });
        var a = first.attribution;
        return { pass: sql.length >= 100000 && first.totalTokens > 0 &&
                first.consumedTokens <= first.totalTokens && !!a &&
                a.total === a.resolved + a.ignored + a.unresolved + a.opaque &&
                first.mermaid === second.mermaid,
            detail: { bytes: sql.length, tokens: first.totalTokens, coverage: first.coverage,
                attribution: a, deterministic: first.mermaid === second.mermaid } };
    }
    [100000, 500000].forEach(function (size) {
        var checked = checkAnalysis(stressSql(size));
        record('large SQL structural analysis · ' + size + ' bytes', checked.pass, checked.detail);
    });
    var files = [{ name: 'scale-100.sql', text: (function () {
                var parts = [];
                for (var i = 1; i <= 100; i++)
                    parts.push('CREATE VIEW dbo.scale_view_' + i + ' AS SELECT id FROM dbo.scale_source_' + i + ';', 'GO');
                return parts.join('\n');
            })() }];
    var estate = analyseEstate(files, { dialect: 'tsql', mode: 'auto', group: false, sources: true });
    record('multi-object estate · approximately 100 SQL objects', estate.objects.length === 100 &&
        estate.graph.nodes.length >= 100 && estate.graph.edges.length >= 100, { objects: estate.objects.length, nodes: estate.graph.nodes.length, edges: estate.graph.edges.length });
    var datasetParts = [];
    for (var d = 1; d <= 25; d++)
        datasetParts.push('<DataSet Name="Dataset' + d + '"><Query><CommandText>' +
            'SELECT id FROM dbo.report_source_' + d + '</CommandText></Query></DataSet>');
    const reportXml = '<Report><DataSets>' + datasetParts.join('') + '</DataSets></Report>';
    var report = parseReport(reportXml);
    var reportGraph = buildReportGraph(report, {});
    record('25 embedded datasets retain their XML evidence and distinct external reads', report.datasetCount === 25 && report.embeddedCount === 25 &&
        reportGraph.stats.datasets === 25 && reportGraph.stats.objects === 25 &&
        datasetParts.every((_, i) => {
            const name = 'Dataset' + (i + 1);
            const node = reportGraph.nodes.find(n => { var _a; return n.cls === 'dsembedded' && ((_a = n.lines) === null || _a === void 0 ? void 0 : _a[0]) === name; });
            const target = reportGraph.nodes.find(n => n.objectId === 'dbo.report_source_' + (i + 1));
            const span = node === null || node === void 0 ? void 0 : node.source;
            return (node === null || node === void 0 ? void 0 : node.provenance) === 'source' && !!span &&
                reportXml.slice(span.start, span.end).includes('Name="' + name + '"') &&
                (target === null || target === void 0 ? void 0 : target.provenance) === 'external' && !target.source &&
                reportGraph.edges.some(e => e.from === node.id && e.to === target.id && e.label === 'read');
        }), { datasets: report.datasetCount, embedded: report.embeddedCount,
        graphStats: reportGraph.stats });
    // Hand-authored pairs. The SQL profile governs routine extraction.
    // DDL uses one shared parser, so check quoted identifiers separately.
    const profiles = [
        ['tsql', 'dbo.[Assign]', 'dbo.[AuditLog]',
            'CREATE PROC dbo.[Assign] AS EXEC dbo.[AuditLog];',
            'CREATE PROC dbo.[AuditLog] AS EXEC dbo.[Assign];'],
        ['db2', 'APP."Assign"', 'APP."AuditLog"',
            'CREATE PROCEDURE APP."Assign"() LANGUAGE SQL BEGIN CALL APP."AuditLog"(); END;',
            'CREATE PROCEDURE APP."AuditLog"() LANGUAGE SQL BEGIN CALL APP."Assign"(); END;'],
        ['plpgsql', 'app."Assign"', 'app."AuditLog"',
            'CREATE PROCEDURE app."Assign"() LANGUAGE plpgsql AS $$ BEGIN CALL app."AuditLog"(); END; $$;',
            'CREATE PROCEDURE app."AuditLog"() LANGUAGE plpgsql AS $$ BEGIN CALL app."Assign"(); END; $$;'],
        ['sqlite', '"Assign"', '"AuditLog"',
            'CREATE VIEW "Assign" AS SELECT id FROM "AuditLog";',
            'CREATE VIEW "AuditLog" AS SELECT id FROM "Assign";']
    ];
    for (const [dialect, first, second, a, b] of profiles) {
        const files = [a, b].map(text => ({ name: 'pair.sql', text }));
        const analysed = analyseEstate(files, { dialect });
        const model = dependencyEstate(analysed.graph, analysed.objects);
        const order = estateOrder(model, 'calls');
        const reads = dialect === 'sqlite';
        record(dialect + ' quoted units retain direction and statement ownership', model.members.length === 2 && model.members[0].name === first && model.members[1].name === second &&
            model.links.length === 2 && model.links.every((link, i) => {
            var _a;
            const span = (_a = link.uses) === null || _a === void 0 ? void 0 : _a[0];
            return link.from === model.members[i].id && link.to === model.members[1 - i].id &&
                link.role === (reads ? 'reads' : 'calls') && !!span &&
                files[i].text.slice(span.start, span.end).includes(i ? first : second);
        }) && order.cycles === (reads ? 0 : 1) && order.confirmed === (reads ? 0 : 2), model);
        const partial = analyseEstate(files.slice(0, 1), { dialect });
        const one = dependencyEstate(partial.graph, partial.objects);
        const external = partial.graph.nodes.find(node => node.provenance === 'external');
        record(dialect + ' missing definition has a use site but no target source or cycle', one.links.length === 1 && !one.links[0].to && !!((_a = one.links[0].uses) === null || _a === void 0 ? void 0 : _a.length) &&
            !!external && !external.source && !estateOrder(one, 'calls').cycles);
    }
    for (const [syntax, table, column] of [
        ['bracket', '[core].[Parent]', '[key]'], ['qualified', '"core"."Parent"', '"key"'], ['local', '"Parent"', '"key"']
    ]) {
        const ddl = 'CREATE TABLE ' + table + '(' + column + ' INTEGER PRIMARY KEY);' +
            'CREATE TABLE Child(fk INTEGER REFERENCES ' + table + '(' + column + '));';
        const model = schemaEstate(parseSchema(ddl)), link = model.links[0];
        const span = (_b = link === null || link === void 0 ? void 0 : link.declarations[0]) === null || _b === void 0 ? void 0 : _b.span;
        record(syntax + ' quoted FK references the exact parent column with declaration evidence', model.members.length === 2 && model.links.length === 1 && link.from === 'CHILD' &&
            link.to === (syntax === 'local' ? 'PARENT' : 'CORE.PARENT') && ((_c = link.pairs) === null || _c === void 0 ? void 0 : _c.join()) === 'fk → key' &&
            link.declarations.length === 1 && !!span && ddl.slice(span.start, span.end).includes('REFERENCES ' + table));
    }
    const broken = parseSchema('CREATE TABLE Broken(id INT REFERENCES Missing(');
    record('truncated DDL is diagnosed without inventing a dependency', !!broken.diagnostics.length && !estateOrder(schemaEstate(broken), 'references').confirmed);
    for (const size of [100, 500, 1000]) {
        const workload = impactWorkload(size), schema = parseSchema(workload.ddl);
        const model = schemaEstate(schema), index = indexEstate(model), order = estateOrder(model, 'references');
        const width = size - 2;
        record(size + ' table fixture reconciles the hub, disconnected table, cycles and source keys', index.members.length === size && index.components === 2 && index.confirmed === workload.edges && !index.uncertain &&
            index.declarations === workload.edges && ((_d = index.neighbours.get('DBO.STUDENT')) === null || _d === void 0 ? void 0 : _d.size) === width &&
            ((_e = index.neighbours.get('ARCHIVE.STUDENT')) === null || _e === void 0 ? void 0 : _e.size) === 0 && order.cycles === (size === 100 ? 0 : 1) &&
            (size === 100 || order.groups.some(g => g.members.length === width && g.witness.length > 0)) &&
            model.links.every(l => {
                var _a;
                const key = l.declarations[0];
                return ((_a = l.pairs) === null || _a === void 0 ? void 0 : _a.length) === 1 && workload.ddl.slice(key.span.start, key.span.end).includes(key.name);
            }));
    }
    for (const count of [100, 750, 2000]) {
        const data = estateWorkload(count);
        const { graph, objects } = analyseEstate(data.files, { dialect: 'tsql' });
        const model = dependencyEstate(graph, objects), index = indexEstate(model), order = estateOrder(model, 'calls');
        const byId = new Map(objects.map(o => [o.id, o.source]));
        const owners = new Map(graph.nodes.map(n => [n.id, byId.get(n.objectId)]));
        const reader = objects[objects.length - 1];
        const { columnFlow, columnFlowGraph } = reader.result;
        record(count + ' definitions retain the complete final column diagram and transitive origin', columnFlow.stats.objects === count - 3 && columnFlow.stats.objectsResolved === count - 3 &&
            columnFlowGraph.stats.objects === count - 3 && columnFlowGraph.nodes.length === count - 2 &&
            columnFlow.objects[reader.name.toUpperCase()].columns[0].source === 'dbo.ExternalSource' &&
            Object.keys(columnFlow.objects).length === count - 3 &&
            Object.keys(objects[0].result.columnFlow.objects).join() === 'DBO.ROOT');
        record(count + ' definitions preserve every reader, owning statement and unresolved endpoint', graph.nodes.length === count + 2 && graph.edges.length === count && model.members.length === count &&
            index.confirmed === count - 2 && index.uncertain === 2 && index.components === 3 &&
            graph.nodes.some(n => n.provenance === 'external' && n.text === 'dbo.ExternalSource' && !n.source) &&
            graph.nodes.some(n => n.provenance === 'synthetic' && n.text === '#Pending' && !n.source) &&
            order.cycles === 1 && order.confirmed === 2 && order.groups.length === count - 1 &&
            model.links.every(link => {
                var _a;
                const span = (_a = link.uses) === null || _a === void 0 ? void 0 : _a[0];
                return !!span && owners.get(link.from).slice(span.start, span.end).includes(link.target);
            }));
        const root = model.members.find(m => m.name === 'dbo.Root');
        const browser = estateNeighbourhood(graph.nodes.map(n => { var _a; return ({ id: n.id, name: ((_a = n.lines) === null || _a === void 0 ? void 0 : _a[0]) || n.text }); }), graph.edges);
        const cursor = Object.assign(Object.assign({}, estateCursor(root.id)), { filter: '-reads' });
        const seen = new Set();
        let bounded = true;
        for (;;) {
            const page = browser.project(cursor);
            bounded = bounded && page.ids.length <= 60 && page.edges.length <= 120 && page.links === data.readers;
            for (const peer of page.peers) {
                bounded = bounded && !seen.has(peer.id) && index.byId.get(peer.id).name.startsWith('dbo.Reader');
                seen.add(peer.id);
            }
            if (++cursor.page >= page.pages)
                break;
        }
        record(count + ' definitions page to every expected reader exactly once', bounded && seen.size === data.readers);
    }
    function scaleGraph(count) {
        var nodes = [];
        var edges = [];
        for (var i = 0; i < count; i++)
            nodes.push({ id: 'scale-' + i, shape: 'rect',
                text: 'Scale node ' + i, cls: 'stmt', source: null, provenance: 'synthetic' });
        for (var e = 1; e < count; e++)
            edges.push({ from: 'scale-' + (e - 1), to: 'scale-' + e,
                label: 'next', style: 'solid', kind: 'dependency' });
        return { nodes: nodes, edges: edges, stats: { nodes: count, edges: edges.length } };
    }
    [100, 250, 500].forEach(function (count) {
        var graph = scaleGraph(count), layout = layoutAnalysis(graph, 'TD');
        var positions = layout.positions;
        var xml = toDrawio(graph, { title: 'scale-' + count, dir: 'TD' });
        var parsed = new DOMParser().parseFromString(xml, 'application/xml');
        record('dependency layout budget · ' + count + ' nodes', Object.keys(positions).length === count && layout.overlaps === 0 &&
            layout.backboneEdges === count - 1 && !parsed.querySelector('parsererror') &&
            toMermaid(graph, 'TD').indexOf('flowchart TD') === 0, { nodes: count, overlaps: layout.overlaps, crossings: layout.crossings,
            backbone: layout.backboneEdges, warnings: layout.warnings });
    });
    SQL_CARTOGRAPHER_REALISTIC_CORPUS.forEach(function (f) {
        var passed = false, detail = {};
        try {
            var result = analyse(f.sql, { dialect: f.dialect, mode: 'auto', group: false, sources: true });
            var a = result.attribution;
            var spans = (result.diagnostics || []).filter(function (d) { return d.scope === 'region'; })
                .every(function (d) { return !!d.span && d.span.start >= 0 && d.span.end > d.span.start && d.span.end <= f.sql.length; });
            var opaque = f.expectsOpaque
                ? (result.diagnostics || []).some(function (d) { return d.code === 'dynamic_sql'; })
                : true;
            passed = result.totalTokens > 0 && !!a && a.total === a.resolved + a.ignored + a.unresolved + a.opaque &&
                result.mermaid.indexOf('flowchart ') === 0 && spans && opaque;
            detail = { dialect: f.dialect, tokens: result.totalTokens, coverage: result.coverage,
                diagnostics: result.diagnostics.length, opaque: opaque, attribution: a };
        }
        catch (err) {
            detail = { error: String(err && err.stack || err) };
        }
        record('realistic anonymised corpus · ' + f.name, passed, detail);
    });
    var passed = results.filter(function (r) { return r.pass; }).length;
    var corpusByDialect = {};
    SQL_CARTOGRAPHER_REALISTIC_CORPUS.forEach(function (f) {
        corpusByDialect[f.dialect] = (corpusByDialect[f.dialect] || 0) + 1;
    });
    window.SQL_CARTOGRAPHER_SCALABILITY_PASS = passed === results.length;
    window.SQL_CARTOGRAPHER_SCALABILITY_RESULT = { passed: passed, total: results.length };
    window.SQL_CARTOGRAPHER_SCALABILITY_DETAIL = results;
    window.SQL_CARTOGRAPHER_REALISTIC_CORPUS_RESULT = { total: SQL_CARTOGRAPHER_REALISTIC_CORPUS.length,
        dialects: corpusByDialect };
    var out = document.getElementById('scalability-results');
    if (out)
        out.textContent = JSON.stringify({ passed: passed, total: results.length,
            failures: results.filter(function (r) { return !r.pass; }) }, null, 2);
    var summary = document.getElementById('scalability-summary');
    if (summary)
        summary.textContent = 'v2.0.0 scale/corpus · ' + passed + '/' + results.length;
})();
//# sourceMappingURL=scalability.js.map