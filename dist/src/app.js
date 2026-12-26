"use strict";
/* sql-cartographer v3.2.0 — flow page controller and explicit navigation. */
(function () {
    if (typeof document === 'undefined')
        return;
    var $ = function (id) { return document.getElementById(id); };
    var sql = $('sql'), gutter = $('gutter'), out = $('mermaid-out'), stage = $('stage'), canvas = $('canvas'), msg = $('msg'), largeInputNotice = $('large-input-notice');
    var scale = 1, panX = 0, panY = 0, selectedFlowNodeId = null, viewportMode = 'reading', lastCode = '', lastDialect = 'tsql', lastGraph = null, lastTitle = '', lastDirection = 'TD', lastResult = null, estate = null, workspaceFiles = null, activeObjectId = null, renderSeq = 0;
    var viewport = { scale: scale, panX: panX, panY: panY }, viewportBeforeFocus = null;
    /* v1.9.0 — the active parsed catalogue plus its raw text and parse
       diagnostics, so Apply/Clear re-run the analysis with (or without) it. */
    var currentCatalogue = null, currentCatalogueText = '', currentCatalogueDiagnostics = [];
    /* v1.12.0 — the active parsed report definition (SSRS/RDL) plus its raw text
       and parse diagnostics, so Apply/Clear re-run the analysis with (or
       without) the report linked to the current object. */
    var currentReport = null, currentReportText = '', currentReportDiagnostics = [];
    var refreshHighlight = sqlHighlight(sql);
    function drawGutter() {
        refreshHighlight();
        var n = sql.value.split('\n').length, s = '';
        for (var i = 1; i <= n; i++)
            s += i + '\n';
        gutter.textContent = s;
        gutter.scrollTop = sql.scrollTop;
    }
    function updateLargeInputNotice() {
        var policy = largeInputPolicy(sql.value.length);
        if (policy.large) {
            largeInputNotice.hidden = false;
            largeInputNotice.textContent = 'Large input (' + Math.round(policy.length / 1000) + ' KB). Automatic analysis is paused while you edit; press Refresh to analyse it.';
        }
        else {
            largeInputNotice.hidden = true;
            largeInputNotice.textContent = '';
        }
        return policy;
    }
    sql.addEventListener('scroll', function () { gutter.scrollTop = sql.scrollTop; });
    sql.addEventListener('input', function () {
        workspaceFiles = null;
        estate = null;
        activeObjectId = null;
        drawGutter();
        updateLargeInputNotice();
        schedule(true);
    });
    sql.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && flowOverview.backFromSource()) {
            e.preventDefault();
            return;
        }
        if (e.key === 'Escape' && beforeFind) {
            e.preventDefault();
            flowFind.back();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            run();
        }
        else if (e.key === 'Tab') {
            e.preventDefault();
            var s = sql.selectionStart, en = sql.selectionEnd;
            sql.value = sql.value.slice(0, s) + '    ' + sql.value.slice(en);
            sql.selectionStart = sql.selectionEnd = s + 4;
            sql.dispatchEvent(new Event('input'));
        }
    });
    var timer = null;
    function schedule(fromEditor) {
        invalidateFlow('Refresh SQL first');
        if (fromEditor === true && largeInputPolicy(sql.value.length).large) {
            timer = null;
            return;
        }
        timer = setTimeout(run, 350);
    }
    function ccNote(cc) {
        if (cc <= 5)
            return 'A gentle path or two. Most readers will hold it all in their head.';
        if (cc <= 10)
            return 'Moderate. Worth a comment block at the top explaining the branches.';
        if (cc <= 20)
            return 'Busy. Consider splitting the work into smaller procedures.';
        return 'Thorny. Every added branch doubles what a tester must remember.';
    }
    function qNote(n) {
        if (n <= 8)
            return 'A short pipeline. Easy to follow from source to result.';
        if (n <= 20)
            return 'Moderate. A comment naming what each CTE is for would repay itself.';
        if (n <= 40)
            return 'Heavy. Each CTE is re-read by its children — worth checking the plan for repeated scans.';
        return 'Very heavy. A materialised staging table may cost less than rebuilding this every run.';
    }
    function setStats(mode, s) {
        var q = mode === 'query', deps = mode === 'dependencies', rep = mode === 'report';
        var rows = rep
            ? [[s.reports, 'Reports'], [s.datasets, 'Datasets'], [s.objects, 'Objects'],
                [s.columns, 'Columns'], [s.embedded, 'Embedded'], [s.shared, 'Shared']]
            : deps
                ? [[s.objects, 'Objects'], [s.external, 'External objects'], [s.reads, 'Reads'],
                    [s.writes, 'Writes'], [s.calls, 'Calls']]
                : q
                    ? [[s.ctes, 'CTEs'], [s.tables, 'Source tables'], [s.joins, 'Joins'],
                        [s.unions, 'Unions'], [s.subs, 'Subqueries'], [s.depth, 'Chain depth']]
                    : [[s.stmt, 'Statements'], [s.branch, 'Branches'], [s.loop, 'Loops'],
                        [s.cat, 'Try/catch'], [s.exit, 'Exit points'], [s.depth, 'Max nesting']];
        $('stats').innerHTML = rows.map(function (r) {
            return '<div class="stat"><b>' + r[0] + '</b><span>' + r[1] + '</span></div>';
        }).join('');
        var val = rep ? (s.reports || 0) + (s.datasets || 0) + (s.objects || 0) + (s.columns || 0)
            : deps ? s.objects + s.external : (q ? s.parts : s.cc);
        var band = (q || deps || rep) ? (val <= 8 ? 1 : val <= 20 ? 2 : val <= 40 ? 3 : 4) :
            (val <= 5 ? 1 : val <= 10 ? 2 : val <= 20 ? 3 : 4);
        var filled = Math.max(1, Math.min(20, (q || deps || rep) ? Math.round(val / 2) : val));
        $('cc-label').textContent = rep ? 'Report chain' : (deps ? 'Estate objects' : (q ? 'Moving parts' : 'Cyclomatic complexity'));
        $('cc-val').textContent = val;
        var meter = $('meter'), html = '';
        meter.setAttribute('data-band', String(band));
        $('complexity-status').setAttribute('data-band', String(band));
        for (var i = 1; i <= 20; i++)
            html += '<div class="seg' + (i <= filled ? ' on' : '') + '"></div>';
        meter.innerHTML = html;
        $('cc-note').textContent = deps
            ? 'Select an object to move from estate dependencies into its internal logic.'
            : (rep
                ? 'Select a dataset in Data Sources → Reports to open its SQL analysis.'
                : (q ? qNote(val) : ccNote(val)));
    }
    function showMsg(text, kind) {
        msg.textContent = text || '';
        msg.classList.toggle('show', !!text);
        msg.classList.toggle('warn', kind === 'warn');
    }
    function analysisOptions() {
        return {
            dialect: $('opt-dialect').value, mode: $('opt-view').value,
            dir: $('opt-dir').value, detail: $('opt-detail').value,
            group: $('opt-group').checked, number: $('opt-number').checked,
            fanIn: $('opt-fanin').checked, sources: $('opt-sources').checked,
            catalogue: currentCatalogue || undefined,
            catalogueDiagnostics: currentCatalogueDiagnostics.slice(),
            reports: currentReport || undefined
        };
    }
    /* v1.9.0 — catalogue status panel. */
    function updateSourceCount() {
        var count = Number(!!currentCatalogue) + Number(!!currentReport);
        $('source-count').hidden = !count;
        $('source-count').textContent = count ? '(' + count + ')' : '';
    }
    function updateCatalogueStatus() {
        updateSourceCount();
        var el = $('catalogue-status');
        if (!currentCatalogue) {
            el.textContent = 'No catalogue loaded.';
            return;
        }
        var summary = catalogueSummary(currentCatalogue);
        var nDiag = currentCatalogueDiagnostics.length;
        el.textContent = 'Loaded: ' + summary + (nDiag ? '; ' + nDiag +
            (nDiag === 1 ? ' diagnostic' : ' diagnostics') : '');
    }
    /* Apply the current Catalogue panel text: parse it (JSON or line format),
       store the parsed catalogue plus parse diagnostics, and re-run. */
    function applyCatalogue() {
        currentCatalogueText = $('catalogue-text').value;
        if (!currentCatalogueText.trim()) {
            currentCatalogue = null;
            currentCatalogueDiagnostics = [];
        }
        else {
            var parsed = parseCatalogue(currentCatalogueText);
            currentCatalogue = parsed.catalogue;
            currentCatalogueDiagnostics = parsed.diagnostics.slice();
        }
        updateCatalogueStatus();
        run();
    }
    /* v1.12.0 — report import. Apply the current Report panel text: parse the
       SSRS/RDL definition, store the parsed report plus its diagnostics, link the
       report to the current analysis, populate the Dataset picker, and re-run. */
    function applyReport() {
        currentReportText = $('report-text').value;
        if (!currentReportText.trim()) {
            currentReport = null;
            currentReportDiagnostics = [];
        }
        else {
            var parsed = parseReport(currentReportText);
            currentReport = parsed;
            currentReportDiagnostics = (parsed.diagnostics || []).slice();
        }
        updateReportStatus();
        populateReportDatasets();
        run();
    }
    /* Populate the Dataset picker from the parsed report: each report's datasets
       are listed with their source kind (embedded / shared / unresolved). */
    function populateReportDatasets() {
        var sel = $('report-dataset-select'), opt;
        sel.innerHTML = '';
        if (!currentReport || !currentReport.datasets.length) {
            opt = document.createElement('option');
            opt.value = '';
            opt.textContent = 'No report loaded';
            sel.appendChild(opt);
            sel.disabled = true;
            return;
        }
        sel.disabled = false;
        currentReport.datasets.forEach(function (ds, idx) {
            var label = ds.name + ' — ' + ds.source + (ds.dataSourceName ? (' · ' + ds.dataSourceName) : '');
            opt = document.createElement('option');
            opt.value = String(idx);
            opt.textContent = label;
            sel.appendChild(opt);
        });
    }
    /* v1.12.0 — report status panel. */
    function updateReportStatus() {
        updateSourceCount();
        var el = $('report-status');
        if (!currentReport) {
            el.textContent = 'No report definition loaded.';
            return;
        }
        var summary = reportSummary(currentReport);
        var nDiag = currentReportDiagnostics.length;
        el.textContent = summary + (nDiag ? '; ' + nDiag + (nDiag === 1 ? ' diagnostic' : ' diagnostics') : '');
    }
    /* v1.8.0 dependency filtering — presentation only. currentFilter() reads the
       filter panel and run() derives a filtered view at render time; the
       underlying estate graph is never mutated. */
    function currentFilter() {
        return {
            reads: $('f-r').checked,
            writes: $('f-w').checked,
            calls: $('f-c').checked,
            external: $('f-e').checked,
            temp: $('f-t').checked,
            focus: $('f-focus').value
        };
    }
    /* v1.13.0 report filtering — presentation only. Reads the report filter panel
       and derives a filtered report view at render time; the underlying report
       graph (and the analysis) is never mutated. */
    function currentReportFilter() {
        return {
            columns: $('rf-cols').checked,
            embedded: $('rf-embedded').checked,
            shared: $('rf-shared').checked,
            unresolved: $('rf-unresolved').checked,
            external: $('rf-external').checked,
            focus: $('rf-focus').value
        };
    }
    /* v1.8.0 workspace persistence — opt-in, versioned, exportable. Every input
       that can change the analysis is captured so Restore reproduces an
       identical analysis. */
    function snapshotOptions() {
        var o = analysisOptions();
        return {
            dialect: $('opt-dialect').value,
            scope: $('opt-scope').value,
            view: o.mode,
            detail: o.detail,
            dir: o.dir,
            group: o.group,
            number: o.number,
            fanIn: o.fanIn,
            sources: o.sources
        };
    }
    function applySnapshot(snap) {
        var o = snap.options;
        $('opt-dialect').value = o.dialect;
        $('opt-scope').value = o.scope;
        $('opt-view').value = o.view;
        $('opt-detail').value = o.detail;
        $('opt-dir').value = o.dir;
        $('opt-group').checked = !!o.group;
        $('opt-number').checked = !!o.number;
        $('opt-fanin').checked = !!o.fanIn;
        $('opt-sources').checked = !!o.sources;
        workspaceFiles = (snap.files && snap.files.length) ? snap.files.slice() : null;
        estate = null;
        activeObjectId = snap.activeObjectId;
        /* v1.9.0 — restore the catalogue (an analysis input) so an identical
           analysis is reproduced. */
        currentCatalogueText = snap.catalogue == null ? '' : snap.catalogue;
        $('catalogue-text').value = currentCatalogueText;
        if (currentCatalogueText.trim()) {
            var parsed = parseCatalogue(currentCatalogueText);
            currentCatalogue = parsed.catalogue;
            currentCatalogueDiagnostics = parsed.diagnostics.slice();
        }
        else {
            currentCatalogue = null;
            currentCatalogueDiagnostics = [];
        }
        updateCatalogueStatus();
        /* v1.12.0 — restore the report definition (an analysis input) so an
           identical analysis is reproduced. */
        currentReportText = snap.report == null ? '' : snap.report;
        $('report-text').value = currentReportText;
        if (currentReportText.trim()) {
            var rp = parseReport(currentReportText);
            currentReport = rp;
            currentReportDiagnostics = (rp.diagnostics || []).slice();
        }
        else {
            currentReport = null;
            currentReportDiagnostics = [];
        }
        updateReportStatus();
        populateReportDatasets();
        if (workspaceFiles && workspaceFiles.length)
            sql.value = workspaceFiles[0].text;
        drawGutter();
        run();
    }
    function updateWsStatus() {
        var el = $('ws-status');
        if (hasSavedWorkspace()) {
            el.textContent = 'A workspace is saved in this browser. Use Restore to load it, Export to download it, or Forget to remove it.';
            el.classList.add('has');
        }
        else {
            el.textContent = 'No workspace is saved in this browser. Save is opt-in and local-only.';
            el.classList.remove('has');
        }
    }
    function objectSource(object, keepFocus = false) {
        return { length: object.source.length, select: function (span) {
                var current = activeObject();
                if (!estate || estate.objects.indexOf(object) < 0 ||
                    (current && sql.value !== current.source)) {
                    showMsg('Refresh the edited SQL before navigating to its source.');
                    return;
                }
                if (span.start < 0 || span.end > object.source.length || span.start >= span.end)
                    return;
                activeObjectId = object.id;
                if (sql.value !== object.source)
                    loadObjectSource(object, keepFocus || !!beforeFind);
                else
                    $('object-select').value = object.id;
                diagnosticSelectSource(sql, gutter, span);
            } };
    }
    function auxiliarySource(id, menuId, text) {
        return { length: text.length, select: function (span) {
                if ($(id).value !== text) {
                    showMsg('Apply the edited input before navigating to its source.');
                    return;
                }
                $('data-sources-menu').open = true;
                $(menuId).open = true;
                diagnosticSelectSource($(id), null, span);
            } };
    }
    function diagnosticSource(diagnostic) {
        if (currentReportDiagnostics.indexOf(diagnostic) >= 0)
            return auxiliarySource('report-text', 'report-menu', currentReportText);
        if (currentCatalogueDiagnostics.indexOf(diagnostic) >= 0)
            return auxiliarySource('catalogue-text', 'catalogue-menu', currentCatalogueText);
        var owner = estate && estate.objects.filter(function (object) {
            return object.diagnostics.indexOf(diagnostic) >= 0;
        })[0];
        return owner ? objectSource(owner) : null;
    }
    function nodeSource(node, keepFocus = false) {
        if ($('opt-scope').value === 'report') {
            /* Report/dataset spans belong to XML. Column spans are dataset-local;
               the report graph does not retain their dataset owner. */
            return ['report', 'dsembedded', 'dsshared', 'dsunresolved'].indexOf(node.cls) >= 0
                ? auxiliarySource('report-text', 'report-menu', currentReportText) : null;
        }
        if ($('opt-scope').value === 'dependencies' && node.provenance !== 'source')
            return null;
        const owner = $('opt-scope').value === 'dependencies'
            ? estate === null || estate === void 0 ? void 0 : estate.objects.find(object => object.id === node.objectId) : activeObject();
        return owner ? objectSource(owner, keepFocus) : null;
    }
    function showDiagnostics(list, extra) {
        renderDiagnosticPanel($('analysis-diagnostic-summary'), $('analysis-diagnostics'), $('analysis-diagnostic-list'), list || [], function (span, diagnostic) {
            var source = diagnosticSource(diagnostic);
            if (source)
                source.select(span);
        }, function (diagnostic) {
            var source = diagnosticSource(diagnostic);
            return !!(source && diagnostic.span && diagnostic.span.end <= source.length);
        });
        showMsg(extra || '', 'warn');
    }
    function setAnalysisHealth(confidence, coverage, diagnosticCount) {
        confidence = Number.isFinite(confidence) ? confidence : 0;
        coverage = Number.isFinite(coverage) ? coverage : 0;
        diagnosticCount = diagnosticCount || 0;
        $('confidence-val').textContent = Math.round(confidence * 100) + '%';
        $('coverage-val').textContent = Math.round(coverage * 100) + '%';
        $('diagnostic-val').textContent = diagnosticCount;
        /* The data-band comes from the same per-region confidence formula as the
           headline number, so the band can never contradict the percentage. */
        $('analysis-health').setAttribute('data-band', confidenceBand(confidence));
        $('analysis-health').title = 'Confidence (formula v1.6.0) = dialect certainty · per-region quality · coverage factor.';
    }
    function mergeConstructCoverage(acc, cc) {
        if (!cc)
            return;
        acc.constructs += cc.constructs;
        acc.resolved += cc.resolved;
        acc.opaque += cc.opaque;
        Object.keys(cc.byKind || {}).forEach(function (k) {
            var into = acc.byKind[k] = acc.byKind[k] || { detected: 0, resolved: 0, opaque: 0 };
            var from = cc.byKind[k];
            into.detected += from.detected;
            into.resolved += from.resolved;
            into.opaque += from.opaque;
        });
    }
    function setConstructCoverage(cc) {
        var val = $('construct-val'), note = $('construct-note');
        if (!cc || !cc.constructs) {
            val.textContent = '—';
            note.textContent = '';
            return;
        }
        val.textContent = cc.resolved + '/' + cc.constructs;
        val.title = 'Constructs detected by the parser, and how many resolved cleanly.';
        var kinds = Object.keys(cc.byKind || {}).map(function (k) {
            var c = cc.byKind[k];
            return k + ' ' + c.resolved + '/' + c.detected + (c.opaque ? ' · ' + c.opaque + ' opaque' : '');
        });
        note.textContent = 'Constructs: ' + cc.constructs + ' detected · ' + cc.resolved +
            ' resolved · ' + cc.opaque + ' opaque' + (kinds.length ? ' — ' + kinds.join(', ') : '');
    }
    function estateHealth(currentEstate) {
        var objects = currentEstate && currentEstate.objects || [];
        if (!objects.length)
            return { confidence: 0, coverage: 0, diagnostics: 0 };
        var confidence = 1, consumed = 0, total = 0, diagnostics = 0;
        objects.forEach(function (o) {
            var r = o.result;
            confidence = Math.min(confidence, r.confidence);
            consumed += r.consumedTokens;
            total += r.totalTokens;
            diagnostics += r.diagnostics.filter(function (d) { return d.severity !== 'info'; }).length;
        });
        diagnostics += currentEstate.diagnostics.filter(d => d.code === 'ambiguous_definition').length;
        return { confidence: confidence, coverage: total ? consumed / total : 1, diagnostics: diagnostics };
    }
    function populateObjects() {
        var picker = $('object-select'), label = $('lbl-object');
        picker.innerHTML = '';
        (estate && estate.objects || []).forEach(function (o) {
            var option = document.createElement('option');
            option.value = o.id;
            option.textContent = o.name + ' — ' + o.kind + (o.file ? ' · ' + o.file : '');
            picker.appendChild(option);
        });
        label.hidden = !(estate && estate.objects.length > 1);
        if (activeObjectId)
            picker.value = activeObjectId;
    }
    function activeObject() {
        if (!estate || !estate.objects.length)
            return null;
        return estate.objects.filter(function (o) { return o.id === activeObjectId; })[0] || estate.objects[0];
    }
    function loadObjectSource(object, keepFocus = false) {
        if (!object)
            return;
        if (!keepFocus)
            clearFlowFocus();
        sql.value = object.source;
        drawGutter();
        $('object-select').value = object.id;
    }
    function run() {
        invalidateFlow('No diagram');
        refreshHighlight();
        var text = sql.value;
        updateLargeInputNotice();
        var opts = analysisOptions(), object, result, scope = $('opt-scope').value;
        /* v1.8.0: the dependency filter panel is only relevant in dependency scope.
           v1.13.0: the report filter panel is only relevant in report scope. */
        $('filter-menu').style.display = scope === 'dependencies' ? '' : 'none';
        $('report-filter-menu').style.display = scope === 'report' ? '' : 'none';
        /* v1.13.0 report intelligence — report → dataset → object → column
           dependency view built from the parsed report definition (Reports menu).
           Presentation-only filtering never mutates the report graph. */
        if (scope === 'report') {
            $('opt-view').disabled = true;
            $('lbl-group').style.display = 'none';
            $('lbl-number').style.display = 'none';
            $('lbl-fanin').style.display = 'none';
            $('lbl-sources').style.display = 'none';
            if (!currentReport || !currentReport.reportCount) {
                showMsg('Load a report definition in Data Sources → Reports, then switch to Report dependencies scope.');
                out.textContent = 'flowchart TD';
                stage.innerHTML = '<div class="empty"><p>Apply a report definition in Data Sources → Reports to see its report → dataset → object → column dependencies.</p></div>';
                stage.classList.add('empty-stage');
                setStats('report', { reports: 0, datasets: 0, objects: 0, columns: 0,
                    embedded: 0, shared: 0, unresolved: 0 });
                setAnalysisHealth(0, 0, 0);
                setConstructCoverage(null);
                $('proc-name').textContent = '';
                lastCode = '';
                lastGraph = null;
                lastTitle = '';
                lastResult = null;
                return;
            }
            var reportGraph = buildReportGraph(currentReport, { catalogue: currentCatalogue || undefined });
            var filteredReport = filterReportGraph(reportGraph, currentReportFilter());
            $('proc-name').textContent = 'Reports · ' + currentReport.reportCount + ' report' + (currentReport.reportCount === 1 ? '' : 's');
            setStats('report', reportGraph.stats);
            setAnalysisHealth(0, 0, currentReportDiagnostics.filter(function (d) {
                return d.severity !== 'info';
            }).length);
            setConstructCoverage(null);
            showDiagnostics(currentReportDiagnostics);
            lastGraph = filteredReport;
            lastResult = null;
            lastTitle = 'sql-cartographer-report';
            lastDirection = opts.dir || 'TD';
            render(filteredReport);
            return;
        }
        if (!text.trim() && !(workspaceFiles && workspaceFiles.length)) {
            showDiagnostics([]);
            clearFlowFocus();
            out.textContent = 'flowchart TD';
            stage.innerHTML = '<div class="empty"><p>Paste SQL on the left. The flowchart updates automatically as you work.</p></div>';
            stage.classList.add('empty-stage');
            setStats('flow', { stmt: 0, branch: 0, loop: 0, cat: 0, exit: 0, depth: 0, cc: 1 });
            setAnalysisHealth(0, 0, 0);
            setConstructCoverage(null);
            $('proc-name').textContent = '';
            $('lbl-object').hidden = true;
            lastCode = '';
            lastGraph = null;
            lastTitle = '';
            lastResult = null;
            estate = null;
            return;
        }
        try {
            if (!workspaceFiles)
                workspaceFiles = [{ name: 'Pasted SQL', text: text }];
            // Textareas normalise CRLF. Analyse the same unit buffer the editor displays.
            estate = analyseEstate(workspaceFiles.map(file => ({ name: file.name, text: file.text.replace(/\r\n?/g, '\n') })), opts);
            if (!activeObjectId || !estate.objects.some(function (o) { return o.id === activeObjectId; }))
                activeObjectId = estate.objects.length ? estate.objects[0].id : null;
            populateObjects();
            object = activeObject();
            if (object && sql.value !== object.source)
                loadObjectSource(object);
        }
        catch (err) {
            flowFind.set([], 'Visible graph', 'Analysis failed');
            showMsg('Could not read that SQL: ' + err.message);
            return;
        }
        if (scope === 'dependencies') {
            /* v1.8.0 dependency filtering (presentation-only): derive a filtered
               view at render time without touching estate.graph, so toggling a
               filter or clearing the focus never changes the analysis. */
            var filtered = filterDependencyGraph(estate.graph, currentFilter());
            $('opt-view').disabled = true;
            $('lbl-group').style.display = 'none';
            $('lbl-number').style.display = 'none';
            $('lbl-fanin').style.display = 'none';
            $('lbl-sources').style.display = 'none';
            $('proc-name').textContent = 'Estate · ' + estate.objects.length + ' object' + (estate.objects.length === 1 ? '' : 's');
            setStats('dependencies', estate.stats);
            var health = estateHealth(estate);
            setAnalysisHealth(health.confidence, health.coverage, health.diagnostics);
            var estateCoverage = { constructs: 0, resolved: 0, opaque: 0, byKind: {} };
            (estate.objects || []).forEach(function (o) {
                mergeConstructCoverage(estateCoverage, o.result && o.result.constructCoverage);
            });
            setConstructCoverage(estateCoverage);
            showDiagnostics(estate.diagnostics);
            lastGraph = filtered;
            lastResult = null;
            lastTitle = 'sql-cartographer-estate';
            lastDirection = opts.dir || 'TD';
            enableDependencyOverview(filtered);
            if (largeDiagram(filtered.nodes.length, filtered.edges.length)) {
                indexFlow(filtered);
                const objects = new Map(estate.objects.map(object => [object.id, object.name]));
                const nodes = filtered.nodes.map(node => {
                    var _a;
                    flowNodes.set(node.id, node);
                    const name = node.provenance === 'source' && objects.get(node.objectId) ||
                        node.resolvedName || ((_a = node.lines) === null || _a === void 0 ? void 0 : _a[0]) || node.text;
                    return { id: node.id, name };
                });
                $('btn-copy').textContent = 'Copy full Mermaid';
                $('btn-svg').textContent = 'Save neighbourhood SVG';
                neighbourhood.open(estateNeighbourhood(nodes, filtered.edges));
            }
            else
                render(filtered);
            return;
        }
        $('opt-view').disabled = false;
        if (!object)
            return;
        result = object.result;
        var st = result.stats;
        $('opt-dialect').options[0].textContent =
            'Detect — ' + (DIALECT_NAMES[result.detected.dialect] || 'T-SQL');
        $('opt-view').options[0].textContent =
            'Auto — ' + (result.mode === 'query' ? 'query structure' : 'control flow');
        var flow = result.mode !== 'query';
        $('lbl-group').style.display = flow ? '' : 'none';
        $('lbl-number').style.display = flow ? '' : 'none';
        $('lbl-fanin').style.display = flow ? '' : 'none';
        $('lbl-sources').style.display = flow ? 'none' : '';
        $('opt-fanin').disabled = flow && !st.cat;
        $('lbl-fanin').classList.toggle('off', flow && !st.cat);
        showDiagnostics(result.diagnostics, result.mode === 'flow' && result.dialect === 'sqlite' && st.branch + st.loop + st.cat === 0
            ? 'SQLite has no procedural language: only triggers with an optional WHEN, and plain statements. A straight line here is the truth, not a failure to read it.'
            : '');
        $('proc-name').textContent = result.header.name || '';
        setStats(result.mode, st);
        setAnalysisHealth(result.confidence, result.coverage, result.diagnostics.filter(function (d) { return d.severity !== 'info'; }).length);
        setConstructCoverage(result.constructCoverage || null);
        lastDialect = result.dialect;
        lastGraph = result.graph;
        lastResult = result;
        lastTitle = result.header.name || 'sql-cartographer';
        lastDirection = opts.dir || 'TD';
        render(result.graph, result.mermaid);
    }
    const flowOverview = createEstateView();
    let drawnGraph = null;
    const flowNodes = new Map();
    const neighbourhood = createEstateBrowser($('view-chart'), flowOverview, () => ({ viewport: Object.assign({}, viewport), selected: selectedFlowNodeId }), (slice, camera) => {
        renderSeq++;
        clearFlowFocus();
        flowElements.clear();
        stage.replaceChildren();
        $('flow-legend').hidden = true;
        drawnGraph = null;
        if (!slice) {
            lastCode = '';
            out.textContent = '%% Choose an object in the overview to draw a neighbourhood. Copy full Mermaid exports the filtered graph.';
            return;
        }
        const graph = Object.assign(Object.assign({}, lastGraph), { nodes: slice.ids.map(id => flowNodes.get(id)), edges: slice.edges.map(i => lastGraph.edges[i]) });
        selectedFlowNodeId = camera ? camera.selected : slice.anchor;
        render(graph, undefined, camera === null || camera === void 0 ? void 0 : camera.viewport);
    }, () => {
        beforeFind = null;
        flowFind.release();
    });
    const flowElements = new Map();
    const flowMatches = new Set();
    let beforeFind = null;
    const flowFind = createDiagramFind('flow', {
        mark(nodes) {
            for (const element of flowMatches)
                element.classList.remove('find-match');
            flowMatches.clear();
            for (const node of nodes) {
                const element = flowElements.get(node.id);
                if (!element)
                    continue;
                element.classList.add('find-match');
                flowMatches.add(element);
            }
        },
        reveal(node) {
            if (!lastGraph)
                return;
            if (!beforeFind)
                beforeFind = {
                    object: activeObject(), selected: selectedFlowNodeId, viewport: Object.assign({}, viewport),
                    chart: $('view-chart').classList.contains('active'),
                    start: sql.selectionStart, end: sql.selectionEnd, scroll: sql.scrollTop
                };
            tab('chart');
            if (neighbourhood.active)
                neighbourhood.reveal(node.id, true);
            else
                selectFlowNode(node, lastGraph);
        },
        restore() {
            var _a;
            const previous = beforeFind;
            if (!previous || !lastGraph)
                return;
            beforeFind = null;
            if (previous.object && (estate === null || estate === void 0 ? void 0 : estate.objects.includes(previous.object)) && sql.value === ((_a = activeObject()) === null || _a === void 0 ? void 0 : _a.source)) {
                activeObjectId = previous.object.id;
                loadObjectSource(previous.object);
            }
            sql.setSelectionRange(previous.start, previous.end);
            sql.scrollTop = previous.scroll;
            if (neighbourhood.active) {
                neighbourhood.restore();
                tab(previous.chart ? 'chart' : 'code');
                return;
            }
            const selected = lastGraph.nodes.find(node => node.id === previous.selected);
            if (selected)
                selectFlowNode(selected, lastGraph);
            else
                clearFlowFocus();
            ({ scale, panX, panY } = previous.viewport);
            apply();
            tab(previous.chart ? 'chart' : 'code');
        }
    });
    flowFind.set([], 'Visible graph', 'No diagram');
    function invalidateFlow(message) {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
        if (selectedFlowNodeId)
            clearFlowFocus();
        beforeFind = null;
        flowOverview.invalidate();
        if (neighbourhood.active) {
            neighbourhood.reset();
            flowNodes.clear();
            $('btn-copy').textContent = 'Copy Mermaid';
            $('btn-svg').textContent = 'Save SVG';
            lastCode = '';
            out.textContent = '';
            stage.replaceChildren();
        }
        drawnGraph = null;
        $('btn-estate').hidden = $('opt-scope').value !== 'dependencies';
        lastGraph = null;
        flowElements.clear();
        flowFind.set([], 'Visible graph', message);
        return ++renderSeq;
    }
    function graphScopeDescription() {
        const scope = $('opt-scope').value;
        const filter = scope === 'dependencies' ? currentFilter() : scope === 'report' ? currentReportFilter() : null;
        const hidden = filter ? Object.keys(filter).filter(k => filter[k] === false) : [];
        return [$('opt-scope').selectedOptions[0].textContent, 'visible graph',
            hidden.length ? 'hidden ' + hidden.join(', ') : '', (filter === null || filter === void 0 ? void 0 : filter.focus) ? 'focus ' + filter.focus : ''].filter(Boolean).join(' · ');
    }
    function indexFlow(graph) {
        var _a;
        const scope = $('opt-scope').value;
        const owners = new Map(((estate === null || estate === void 0 ? void 0 : estate.objects) || []).map(object => [object.id, object]));
        const activeFile = scope === 'internal' ? (_a = activeObject()) === null || _a === void 0 ? void 0 : _a.file : '';
        const items = graph.nodes.map(node => {
            const definition = scope === 'dependencies' && node.provenance === 'source' && owners.get(node.objectId);
            const name = definition ? definition.name : node.ambiguous ? node.lines[0] : node.resolvedName || node.text;
            const owner = definition ? definition.file + ' · ' + definition.id :
                activeFile ? activeFile + ' · ' + node.id : node.id;
            return { value: node, name: name.replace(/\s+/g, ' '), kind: definition ? definition.kind :
                    node.ambiguous ? 'Ambiguous' : node.provenance === 'external' ? 'external' : node.cls,
                owner, label: scope === 'internal' ? node.text.replace(/\s+/g, ' ') : undefined };
        });
        flowFind.set(items, graphScopeDescription(), items.length ? '' : 'No visible nodes');
    }
    // Evidence is available even if Mermaid is slow or cannot render this graph.
    function enableDependencyOverview(graph) {
        const description = graphScopeDescription();
        flowOverview.enable(() => ({
            model: dependencyEstate(graph, estate.objects), scope: description, selectedId: selectedFlowNodeId,
            callsHidden: !currentFilter().calls,
            statement(actor, span) {
                var _a;
                if (graph !== lastGraph)
                    return;
                const node = graph.nodes.find(item => item.id === actor);
                if (node)
                    (_a = nodeSource(node, true)) === null || _a === void 0 ? void 0 : _a.select(span);
            },
            reveal(id) {
                if (graph !== lastGraph)
                    return;
                const node = graph.nodes.find(item => item.id === id);
                if (!node)
                    return;
                if (neighbourhood.active) {
                    beforeFind = null;
                    flowFind.release();
                    tab('chart');
                    neighbourhood.reveal(id);
                    return;
                }
                if (!flowElements.size) {
                    // The render callback can frame this choice once the SVG exists.
                    tab('chart');
                    selectedFlowNodeId = id;
                    return;
                }
                beforeFind = null;
                flowFind.release();
                tab('chart');
                selectFlowNode(node, graph);
            }
        }));
    }
    function selectFlowNode(node, graph) {
        if (!selectedFlowNodeId) {
            viewportBeforeFocus = { scale: viewport.scale, panX: viewport.panX, panY: viewport.panY };
        }
        selectedFlowNodeId = node.id;
        var panel = $('flow-inspector');
        panel.hidden = false;
        $('flow-clear-focus').hidden = false;
        flowDiagramSetFocus(stage, graph, node.id, neighbourhood.trail);
        const definition = $('opt-scope').value === 'dependencies' && node.provenance === 'source'
            ? estate === null || estate === void 0 ? void 0 : estate.objects.find(object => object.id === node.objectId) : null;
        var source = nodeSource(node);
        flowDiagramRenderInspector(panel, graph, node, source ? source.length : 0, source ? span => {
            if (drawnGraph === graph && node.id === selectedFlowNodeId)
                source.select(span);
        } : function () { }, definition
            ? function () {
                if (drawnGraph !== graph || node.id !== selectedFlowNodeId)
                    return;
                clearFlowFocus();
                activeObjectId = node.objectId || null;
                var object = activeObject();
                loadObjectSource(object);
                $('opt-scope').value = 'internal';
                run();
            }
            : null, definition);
        if (!$('flow-source-actions').querySelector('[data-action="source"]')) {
            const note = document.createElement('p');
            note.className = 'flow-inspector-evidence';
            note.textContent = 'Source location unavailable';
            $('flow-inspector-body').append(note);
        }
        flowDiagramFrameFocus(stage, canvas, viewport, graph, node.id, panel);
        scale = viewport.scale;
        panX = viewport.panX;
        panY = viewport.panY;
    }
    function clearFlowFocus() {
        selectedFlowNodeId = null;
        $('flow-inspector').hidden = true;
        $('flow-clear-focus').hidden = true;
        if (drawnGraph)
            flowDiagramSetFocus(stage, drawnGraph, null);
        if (viewportBeforeFocus) {
            viewport.scale = viewportBeforeFocus.scale;
            viewport.panX = viewportBeforeFocus.panX;
            viewport.panY = viewportBeforeFocus.panY;
            scale = viewport.scale;
            panX = viewport.panX;
            panY = viewport.panY;
            flowDiagramApply(stage, viewport);
            viewportBeforeFocus = null;
        }
    }
    function attachNodeLinks(graph) {
        flowElements.clear();
        flowDiagramAttachNodes(stage, graph, function (node) {
            if (drawnGraph !== graph)
                return;
            beforeFind = null;
            flowFind.release();
            neighbourhood.release();
            selectFlowNode(node, graph);
        }, flowElements);
    }
    function render(graph, darkSource, restore) {
        const preserveView = drawnGraph === graph && flowElements.size > 0 && !restore;
        drawnGraph = graph;
        var code = pageTheme.light || !darkSource ? toMermaid(graph, lastDirection, pageTheme.light) : darkSource;
        lastCode = code;
        out.textContent = (neighbourhood.scope ? '%% ' + neighbourhood.scope + '\n' : '') + code;
        if (typeof mermaid === 'undefined') {
            showMsg('Mermaid could not be loaded. The Mermaid tab still holds your diagram source.');
            return;
        }
        const recolour = neighbourhood.active || flowElements.size > 0;
        if (!recolour)
            flowFind.set([], 'Visible graph', 'Drawing…');
        var ticket = ++renderSeq;
        flowDiagramRender(stage, code, graph, mermaid, function () { return ticket === renderSeq; }, function () {
            $('btn-svg').disabled = false;
            attachNodeLinks(graph);
            if (recolour)
                flowFind.repaint();
            else
                indexFlow(graph);
            flowDiagramRenderLegend($('flow-legend'), $('flow-legend-items'), graph);
            // Keep the current viewport and inspector when only the palette changes.
            if (preserveView) {
                if (selectedFlowNodeId)
                    flowDiagramSetFocus(stage, graph, selectedFlowNodeId, neighbourhood.trail);
                return;
            }
            if (selectedFlowNodeId) {
                var selected = graph.nodes.filter(function (node) {
                    return node.id === selectedFlowNodeId;
                })[0];
                if (selected)
                    selectFlowNode(selected, graph);
                else
                    clearFlowFocus();
            }
            if (!selectedFlowNodeId)
                fit(viewportMode);
            if (restore) {
                ({ scale, panX, panY } = restore);
                apply();
            }
        }, function (message) {
            if (!neighbourhood.active)
                flowFind.set([], 'Visible graph', 'Drawing failed');
            showMsg('Mermaid could not draw this chart: ' + message +
                '\n\nThe Mermaid tab still holds the source.');
        });
    }
    /* zoom + pan */
    function syncViewport() { viewport.scale = scale; viewport.panX = panX; viewport.panY = panY; }
    let autoFit = true;
    function apply() { autoFit = false; syncViewport(); flowDiagramApply(stage, viewport); }
    function fit(mode = viewportMode) {
        viewportMode = mode;
        autoFit = true;
        if (!canvas.clientWidth || !canvas.clientHeight)
            return;
        flowDiagramFit(stage, canvas, viewport, mode);
        scale = viewport.scale;
        panX = viewport.panX;
        panY = viewport.panY;
    }
    if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(function () {
            if (autoFit && !selectedFlowNodeId && drawnGraph && stage.querySelector('svg'))
                fit();
        }).observe(canvas);
    }
    function zoom(factor, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
        // A very large overview can start below the manual zoom floor.
        const next = Math.max(Math.min(scale, 0.1), Math.min(4, scale * factor));
        panX = x - (x - panX) * next / scale;
        panY = y - (y - panY) * next / scale;
        scale = next;
        apply();
    }
    $('z-in').onclick = function () { zoom(1.2); };
    $('z-out').onclick = function () { zoom(1 / 1.2); };
    $('z-fit').onclick = function () {
        $('flow-legend').open = false;
        fit('overview');
    };
    // The clipped canvas cannot scroll a tabbed SVG step into view natively.
    stage.addEventListener('focusin', function (event) {
        const target = event.target;
        if (!(target instanceof Element) || !target.matches('.node:focus-visible'))
            return;
        const box = target.getBoundingClientRect(), frame = canvas.getBoundingClientRect();
        const inspector = $('flow-inspector').getBoundingClientRect();
        const right = inspector.top < frame.bottom && inspector.left > frame.left ? inspector.left : frame.right;
        const gap = 6;
        function shift(start, end, min, max) {
            if (end - start > max - min - gap * 2)
                return (min + max - start - end) / 2;
            if (start < min + gap)
                return min + gap - start;
            return Math.min(0, max - gap - end);
        }
        const dx = shift(box.left, box.right, frame.left, right);
        const dy = shift(box.top, box.bottom, frame.top, frame.bottom);
        if (dx || dy) {
            panX += dx;
            panY += dy;
            apply();
        }
    });
    $('flow-clear-focus').onclick = function () {
        beforeFind = null;
        flowFind.release();
        clearFlowFocus();
    };
    var dragging = false, didDrag = false, dragStartX = 0, dragStartY = 0, dragPanX = 0, dragPanY = 0;
    canvas.addEventListener('mousedown', function (e) {
        didDrag = false;
        if (e.button !== 0 || e.target.closest('button,input,select,textarea,a,summary'))
            return;
        dragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragPanX = panX;
        dragPanY = panY;
    });
    window.addEventListener('mousemove', function (e) {
        if (!dragging)
            return;
        var dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4)
            didDrag = true;
        if (!didDrag)
            return;
        e.preventDefault();
        canvas.classList.add('dragging');
        panX = dragPanX + dx;
        panY = dragPanY + dy;
        apply();
    });
    function endCanvasDrag() {
        dragging = false;
        canvas.classList.remove('dragging');
    }
    window.addEventListener('mouseup', endCanvasDrag);
    window.addEventListener('blur', endCanvasDrag);
    canvas.addEventListener('click', function (e) {
        if (!didDrag || e.detail === 0)
            return;
        didDrag = false;
        e.stopPropagation();
        e.preventDefault();
    }, true);
    canvas.addEventListener('wheel', function (e) {
        if (!e.ctrlKey && !e.metaKey)
            return;
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        zoom(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
    /* tabs */
    function tab(which) {
        var chart = which === 'chart';
        $('tab-chart').setAttribute('aria-selected', String(chart));
        $('tab-code').setAttribute('aria-selected', String(!chart));
        $('view-chart').classList.toggle('active', chart);
        $('view-code').classList.toggle('active', !chart);
    }
    $('tab-chart').onclick = function () { tab('chart'); };
    $('tab-code').onclick = function () { tab('code'); };
    /* actions */
    $('btn-analysis-details').onclick = function () {
        var panel = $('analysis-details'), expanded = this.getAttribute('aria-expanded') === 'true';
        this.setAttribute('aria-expanded', String(!expanded));
        panel.hidden = expanded;
    };
    var commandMenus = document.querySelectorAll('.command-menu');
    Array.prototype.forEach.call(commandMenus, function (menu) {
        menu.addEventListener('toggle', function () {
            if (!menu.open)
                return;
            Array.prototype.forEach.call(commandMenus, function (other) {
                if (other !== menu)
                    other.open = false;
            });
        });
    });
    document.addEventListener('click', function (e) {
        if (e.target.closest('.command-menu'))
            return;
        Array.prototype.forEach.call(commandMenus, function (menu) { menu.open = false; });
    });
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape')
            return;
        Array.prototype.forEach.call(commandMenus, function (menu) {
            if (menu.open && menu.contains(document.activeElement))
                menu.querySelector('summary').focus();
            menu.open = false;
        });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.menu-action'), function (action) {
        action.addEventListener('click', function () {
            Array.prototype.forEach.call(commandMenus, function (menu) { menu.open = false; });
        });
    });
    $('btn-draw').onclick = run;
    $('source-import').onclick = $('btn-import').onclick = function () { $('file-input').click(); };
    $('file-input').onchange = function () {
        var files = Array.prototype.slice.call(this.files || []);
        if (!files.length)
            return;
        const ticket = invalidateFlow('Reading files…');
        Promise.all(files.map(function (file) {
            return file.text().then(function (text) { return { name: file.name, text: text }; });
        })).then(function (loaded) {
            if (ticket !== renderSeq)
                return;
            workspaceFiles = loaded;
            estate = null;
            activeObjectId = null;
            run();
        }).catch(function (err) {
            if (ticket !== renderSeq)
                return;
            invalidateFlow('Import failed');
            showMsg('Could not read those files: ' + err.message);
        });
        this.value = '';
    };
    lessonPickerAttach({
        inputId: 'sql', menuId: 'guided-lesson-menu', dialogId: 'lesson-confirm',
        confirmId: 'lesson-confirm-apply', cancelId: 'lesson-confirm-cancel',
        closePanelId: 'guided-lesson-close', panelId: 'guided-lesson-panel',
        titleId: 'guided-lesson-title', goalId: 'guided-lesson-goal',
        stepsId: 'guided-lesson-steps', lessons: SQL_CARTOGRAPHER_LESSONS,
        extraButtons: [{ id: 'btn-sample', createLesson: function () {
                    var choice = $('opt-dialect').value;
                    var dialect = choice === 'auto' ? lastDialect : choice;
                    return { id: 'advanced-sample', title: dialect.toUpperCase() + ' sample',
                        goal: 'Representative ' + dialect.toUpperCase() + ' SQL for exploring the full analyser.',
                        dialect: dialect, view: 'flow', source: SQL_CARTOGRAPHER_SAMPLES[dialect] || SQL_CARTOGRAPHER_SAMPLES.tsql,
                        steps: [], showPanel: false };
                } }],
        onLoad: function (lesson) {
            clearFlowFocus();
            workspaceFiles = null;
            estate = null;
            activeObjectId = null;
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            $('opt-dialect').value = lesson.dialect;
            $('opt-view').value = lesson.view === 'query' ? 'query' : 'flow';
            $('opt-scope').value = 'internal';
            sql.value = lesson.source;
            drawGutter();
            updateLargeInputNotice();
            run();
        }
    });
    $('btn-clear').onclick = function () {
        clearFlowFocus();
        workspaceFiles = null;
        estate = null;
        activeObjectId = null;
        sql.value = '';
        drawGutter();
        run();
        sql.focus();
    };
    $('opt-dir').onchange = run;
    $('opt-detail').onchange = run;
    $('opt-group').onchange = run;
    $('opt-dialect').onchange = run;
    $('opt-view').onchange = run;
    $('opt-sources').onchange = run;
    $('opt-number').onchange = run;
    $('opt-fanin').onchange = run;
    $('opt-scope').onchange = run;
    /* v1.8.0 dependency filter controls (presentation-only; re-run derives a
       new filtered view without touching estate.graph). */
    $('f-r').onchange = run;
    $('f-w').onchange = run;
    $('f-c').onchange = run;
    $('f-e').onchange = run;
    $('f-t').onchange = run;
    $('f-focus').addEventListener('input', schedule);
    $('btn-filter-reset').onclick = function () {
        $('f-r').checked = true;
        $('f-w').checked = true;
        $('f-c').checked = true;
        $('f-e').checked = true;
        $('f-t').checked = true;
        $('f-focus').value = '';
        run();
    };
    /* v1.13.0 report filter controls (presentation-only; re-run derives a new
       filtered report view without touching the underlying report graph). */
    $('rf-cols').onchange = run;
    $('rf-embedded').onchange = run;
    $('rf-shared').onchange = run;
    $('rf-unresolved').onchange = run;
    $('rf-external').onchange = run;
    $('rf-focus').addEventListener('input', schedule);
    $('btn-report-filter-reset').onclick = function () {
        $('rf-cols').checked = true;
        $('rf-embedded').checked = true;
        $('rf-shared').checked = true;
        $('rf-unresolved').checked = true;
        $('rf-external').checked = true;
        $('rf-focus').value = '';
        run();
    };
    $('object-select').onchange = function () {
        clearFlowFocus();
        activeObjectId = this.value;
        loadObjectSource(activeObject());
        run();
    };
    function fullMermaid() {
        return neighbourhood.active ? toMermaid(lastGraph, lastDirection, pageTheme.light) : lastCode;
    }
    $('btn-copy').onclick = function () {
        var b = $('btn-copy'), old = b.textContent;
        navigator.clipboard.writeText(fullMermaid() || out.textContent).then(function () {
            b.textContent = 'Copied';
            setTimeout(function () { if (b.textContent === 'Copied')
                b.textContent = old; }, 1400);
        }, function () { b.textContent = 'Copy failed'; setTimeout(function () { if (b.textContent === 'Copy failed')
            b.textContent = old; }, 1400); });
    };
    function flash(btn, word) {
        var old = btn.textContent;
        btn.textContent = word;
        setTimeout(function () { btn.textContent = old; }, 1500);
    }
    $('btn-narrate').onclick = function () {
        var b = $('btn-narrate');
        if (!lastCode && !neighbourhood.active) {
            showMsg('Draw a chart first — the prompt carries the extracted structure with it.');
            return;
        }
        var selectedDialect = $('opt-dialect').value === 'auto'
            ? lastDialect : $('opt-dialect').value;
        var text = narrationPrompt(fullMermaid(), sql.value, selectedDialect);
        navigator.clipboard.writeText(text).then(function () { flash(b, 'Copied — paste into any model'); }, function () { flash(b, 'Copy failed'); });
    };
    $('btn-svg').onclick = function () {
        var svg = stage.querySelector('svg');
        if (!svg) {
            showMsg('Draw a chart first, then it can be saved.');
            return;
        }
        const clone = flowDiagramCloneForExport(svg);
        if (neighbourhood.scope) {
            const desc = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
            desc.textContent = neighbourhood.scope;
            clone.prepend(desc);
        }
        var data = new XMLSerializer().serializeToString(clone);
        var blob = new Blob([data], { type: 'image/svg+xml' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = ($('proc-name').textContent || 'sql-cartographer').replace(/[^\w.-]/g, '_') + (neighbourhood.active ? '-neighbourhood' : '') + '.svg';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    };
    $('btn-drawio').onclick = function () {
        if (!lastGraph) {
            showMsg('Draw a chart first, then it can be exported to draw.io.');
            return;
        }
        var data = toDrawio(lastGraph, { title: lastTitle, dir: lastDirection });
        var blob = new Blob([data], { type: 'application/xml' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = (lastTitle || 'sql-cartographer').replace(/[^\w.-]/g, '_') + '.drawio';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    };
    /* v1.8.0 workspace persistence — every action below is an explicit, opt-in
       user action. Nothing is ever written to or read from storage on load. */
    $('btn-ws-save').onclick = function () {
        var files = workspaceFiles || [{ name: 'Pasted SQL', text: sql.value }];
        var snap = buildWorkspaceSnapshot({ files: files, options: snapshotOptions(),
            activeObjectId: activeObjectId, catalogue: currentCatalogueText,
            report: currentReportText });
        var ok = writeWorkspace(snap);
        updateWsStatus();
        flash($('btn-ws-save'), ok ? 'Saved' : 'Save failed');
    };
    $('btn-ws-restore').onclick = function () {
        var snap = readWorkspace();
        if (!snap) {
            if (workspaceLastError() === 'future_workspace_version') {
                showMsg('This workspace was created by a newer unsupported SQL Cartographer version. It was not changed; upgrade SQL Cartographer before restoring it.');
                flash($('btn-ws-restore'), 'Newer version');
            }
            else if (workspaceLastError()) {
                showMsg('The saved workspace could not be read. It was not changed; use Forget only if you want to remove it.');
                flash($('btn-ws-restore'), 'Unreadable');
            }
            else
                flash($('btn-ws-restore'), 'None saved');
            return;
        }
        applySnapshot(snap);
    };
    $('btn-ws-export').onclick = function () {
        var snap = readWorkspace();
        if (!snap) {
            flash($('btn-ws-export'), 'Nothing saved');
            return;
        }
        var blob = new Blob([serializeWorkspace(snap)], { type: 'application/json' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'sql-cartographer-workspace.json';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    };
    $('btn-ws-forget').onclick = function () {
        clearWorkspace();
        updateWsStatus();
        flash($('btn-ws-forget'), 'Forgotten');
    };
    // A later edit or another import supersedes pending file reads.
    function readInput(file, applyInput, kind) {
        const ticket = invalidateFlow('Reading ' + kind + '…');
        file.text().then(text => {
            if (ticket !== renderSeq)
                return;
            applyInput(text);
        }).catch(error => {
            if (ticket !== renderSeq)
                return;
            invalidateFlow('Import failed');
            showMsg('Could not read that ' + kind + ' file: ' + error.message);
        });
    }
    $('btn-ws-import').onclick = function () { $('ws-file-input').click(); };
    $('ws-file-input').onchange = function () {
        var file = (this.files && this.files[0]);
        if (!file)
            return;
        readInput(file, function (text) {
            var parsed = parseWorkspace(text);
            if (parsed.error || !parsed.snapshot) {
                invalidateFlow('Import failed · refresh SQL');
                showMsg(parsed.error === 'future_workspace_version'
                    ? 'This workspace was created by a newer unsupported SQL Cartographer version. It was not imported or changed; upgrade SQL Cartographer before opening it.'
                    : 'That file is not a valid SQL Cartographer workspace export.');
                return;
            }
            applySnapshot(parsed.snapshot);
            updateWsStatus();
        }, 'workspace');
        this.value = '';
    };
    /* v1.9.0 — catalogue import (paste or file), Apply, and Clear. Apply parses
       JSON or the simple line format, stores the parsed catalogue, and re-runs
       so verified external/source objects resolve immediately. */
    $('btn-catalogue-import').onclick = function () { $('catalogue-file-input').click(); };
    $('catalogue-file-input').onchange = function () {
        var file = (this.files && this.files[0]);
        if (!file)
            return;
        readInput(file, function (text) {
            $('catalogue-text').value = text;
            applyCatalogue();
        }, 'catalogue');
        this.value = '';
    };
    $('btn-catalogue-apply').onclick = applyCatalogue;
    $('btn-catalogue-clear').onclick = function () {
        $('catalogue-text').value = '';
        currentCatalogue = null;
        currentCatalogueDiagnostics = [];
        currentCatalogueText = '';
        updateCatalogueStatus();
        run();
    };
    updateCatalogueStatus();
    /* v1.12.0 — report import (paste or file), Apply, and Clear. Apply parses the
       SSRS/RDL definition, stores the parsed report, links it to the current
       analysis, populates the Dataset picker, and re-runs so report diagnostics
       surface in the findings panel. */
    $('btn-report-import').onclick = function () { $('report-file-input').click(); };
    $('report-file-input').onchange = function () {
        var file = (this.files && this.files[0]);
        if (!file)
            return;
        readInput(file, function (text) {
            $('report-text').value = text;
            applyReport();
        }, 'report');
        this.value = '';
    };
    $('btn-report-apply').onclick = applyReport;
    $('btn-report-clear').onclick = function () {
        $('report-text').value = '';
        currentReport = null;
        currentReportDiagnostics = [];
        currentReportText = '';
        updateReportStatus();
        populateReportDatasets();
        run();
    };
    /* Selecting a dataset loads its embedded SQL into the editor and re-runs the
       analysis so each dataset links to its SQL analysis. Shared and unresolved
       datasets have no command text; they stay listed for provenance. */
    $('report-dataset-select').onchange = function () {
        var idx = parseInt(this.value, 10);
        if (!currentReport || Number.isNaN(idx))
            return;
        var ds = currentReport.datasets[idx];
        if (!ds)
            return;
        if (ds.source !== 'embedded' || !ds.sql) {
            showMsg('Dataset "' + ds.name + '" is ' + (ds.source === 'shared'
                ? 'a shared dataset (reference ' + (ds.sharedReference || '?') + '); its SQL lives in the shared dataset definition.'
                : 'unresolved and has no command text to analyse.'));
            return;
        }
        sql.value = ds.sql;
        workspaceFiles = [{ name: 'Dataset: ' + ds.name, text: ds.sql }];
        estate = null;
        activeObjectId = null;
        drawGutter();
        run();
    };
    updateReportStatus();
    populateReportDatasets();
    function configureChart() {
        if (typeof mermaid === 'undefined')
            return;
        var light = pageTheme.light;
        mermaid.initialize({
            startOnLoad: false, theme: 'base', securityLevel: 'strict',
            flowchart: { htmlLabels: true, curve: 'basis', nodeSpacing: 34, rankSpacing: 44, useMaxWidth: false },
            themeVariables: {
                background: light ? '#fafbfc' : '#111a21', primaryColor: light ? '#f8fafc' : '#1e2b35',
                primaryTextColor: light ? '#1c2b36' : '#e7eef3', textColor: light ? '#1c2b36' : '#e7eef3',
                edgeLabelBackground: light ? '#fafbfc' : '#18232c',
                primaryBorderColor: '#516878', lineColor: light ? '#516878' : '#7c93a5',
                tertiaryColor: light ? '#f1f5f9' : '#18232c',
                fontFamily: 'IBM Plex Sans, system-ui, sans-serif', fontSize: '13px'
            }
        });
    }
    configureChart();
    document.addEventListener('themechange', function () {
        configureChart();
        if (drawnGraph && lastCode) {
            // The previous SVG remains visible until Mermaid completes the new one.
            $('btn-svg').disabled = true;
            render(drawnGraph);
        }
    });
    drawGutter();
    updateWsStatus();
    /* Local-only guarantee (v1.8.0): persistence is opt-in only — nothing is
       written to or restored from storage on load. This attribute lets the
       release smoke test assert the app initialises local-only. */
    document.documentElement.setAttribute('data-workspace-optin', '1');
    document.documentElement.setAttribute('data-sql-cartographer-ready', String(typeof mermaid !== 'undefined' &&
        typeof tokenize === 'function' &&
        typeof detectDialect === 'function' &&
        typeof analyse === 'function' &&
        typeof toDrawio === 'function' &&
        typeof buildWorkspaceSnapshot === 'function' &&
        typeof filterDependencyGraph === 'function' &&
        typeof parseReport === 'function' &&
        typeof buildReportGraph === 'function' &&
        typeof filterReportGraph === 'function'));
})();
//# sourceMappingURL=app.js.map