"use strict";
/* sql-cartographer v2.6.0 — ERD query-builder browser interaction suite.
   Drives erd.html in an iframe: query mode, on-card picking, join and problem
   cards, teaching by clicks, self joins, SQL options, highlighting, resize,
   Find, and the only-used filter. Publishes pass/fail on the page body so the
   correctness workflow can gate on it. */
(function () {
    var frame = document.getElementById('app'), output = document.getElementById('results');
    var results = [];
    function record(name, pass, detail) {
        results.push({ name: name, pass: pass, detail: pass ? '' : detail });
    }
    function finish() {
        var passed = results.filter(function (entry) { return entry.pass; }).length;
        document.body.className = passed === results.length ? 'pass' : 'fail';
        document.getElementById('summary').textContent = passed + '/' + results.length + ' tests passed';
        output.textContent = JSON.stringify(results, null, 2);
        /* Named result for scripts/test-all.mjs, which reads this instead of
           scraping the DOM. */
        window.SQL_CARTOGRAPHER_ERD_UI_PASS = passed === results.length;
    }
    function wait(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }
    /* Overlay drawing is animation-frame driven; poll for the expected state
       instead of assuming a fixed delay. The budget is generous because CI
       runners draw the overlay far more slowly than a desktop browser. */
    var POLL_TIMEOUT_MS = 10000;
    function until(check, timeoutMs) {
        var deadline = Date.now() + timeoutMs;
        return new Promise(function (resolve) {
            (function poll() {
                if (check()) {
                    resolve(true);
                    return;
                }
                if (Date.now() >= deadline) {
                    resolve(false);
                    return;
                }
                setTimeout(poll, 50);
            })();
        });
    }
    function ready(d) {
        return d.documentElement.getAttribute('data-sql-cartographer-ready') === 'true';
    }
    frame.addEventListener('load', function () { run(); });
    // The iframe may already have fired 'load' before this script ran (a fast
    // local machine races the off-screen frame), but its document may still be
    // the initial about:blank. Only start once the real page is present, and
    // let the 'load' listener handle the normal case.
    function pageLoaded() {
        try {
            return !!frame.contentDocument && frame.contentDocument.readyState === 'complete' &&
                frame.contentDocument.location.href.indexOf('about:blank') < 0;
        }
        catch (err) {
            return false;
        }
    }
    if (pageLoaded())
        run();
    function run() {
        if (frame.__sqlCartographerRan)
            return;
        frame.__sqlCartographerRan = true;
        var d = frame.contentDocument;
        var body = frame.contentWindow;
        body.onerror = function (message) { record('no runtime errors: ' + message, false); };
        (async function () {
            var _a, _b, _c, _d, _e;
            var tries = 0;
            while (!ready(d) && tries++ < 150)
                await wait(100);
            if (!ready(d)) {
                record('erd page initializes', false, 'data-sql-cartographer-ready never set');
                finish();
                return;
            }
            var get = function (id) { return d.getElementById(id); };
            var sql = function () { return get('qb-sql-out').textContent || ''; };
            var pick = function (entity, column) {
                var box = d.querySelector('#erd-cards .erd-card[data-entity-id="' +
                    entity + '"] input.qb-pick[data-column="' + column + '"]');
                if (!box)
                    return false;
                box.click();
                return true;
            };
            var rowPick = function (entity, column) {
                var row = d.querySelector('#erd-cards .erd-card[data-entity-id="' +
                    entity + '"] li[data-column="' + column + '"]');
                if (!row)
                    return false;
                row.click();
                return true;
            };
            get('btn-erd-sample').click();
            await wait(250);
            record('ERD highlights sample DDL in an inert mirror', !!d.querySelector('.sql-highlight[aria-hidden=true] .sql-keyword') &&
                !!d.querySelector('.sql-highlight .sql-type') && get('erd-sql').classList.contains('sql-colored'));
            record('sample opens at the first line', get('erd-sql').selectionStart === 0 && get('erd-sql').scrollTop === 0);
            /* ---- query mode ---- */
            record('query button exists and starts unpressed', !!get('btn-erd-query') &&
                get('btn-erd-query').getAttribute('aria-pressed') === 'false' &&
                d.querySelectorAll('#erd-cards input.qb-pick').length === 0);
            get('btn-erd-query').click();
            await wait(250);
            record('query mode adds checkboxes and opens the window', get('btn-erd-query').getAttribute('aria-pressed') === 'true' &&
                get('qb-float').hidden === false &&
                d.querySelectorAll('#erd-cards input.qb-pick').length > 10);
            record('query mode suspends compact boxes', get('erd-compact').disabled === true);
            record('empty state explains picking', sql().indexOf('Pick columns on the diagram') >= 0);
            record('empty mode announces a concise status', (get('qb-status').textContent || '').indexOf('No columns picked') >= 0);
            record('query file menu is available', !!get('qb-query-menu') && !!get('qb-query-name') &&
                !!get('btn-qb-export') && !!get('btn-qb-import') &&
                !!get('btn-qb-download'));
            record('export and download are disabled with no picks', get('btn-qb-export').disabled === true &&
                get('btn-qb-download').disabled === true);
            d.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
            record('Q toggles query mode off', get('qb-float').hidden === true);
            d.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
            record('Q toggles query mode back on', get('qb-float').hidden === false);
            await wait(150);
            /* ---- picking ---- */
            const builder = get('qb-float'), diagramCanvas = get('erd-canvas');
            const positions = () => Array.from(d.querySelectorAll('.erd-card'), card => [card.style.left, card.style.top].join(',')).join('|');
            const originalPositions = positions();
            frame.style.width = '1920px';
            record('wide builder sits beside the diagram', builder.offsetWidth > 0 &&
                builder.getBoundingClientRect().left >= diagramCanvas.getBoundingClientRect().right);
            frame.style.width = '1366px';
            record('lower builder leaves both canvas and zoom controls clear', builder.getBoundingClientRect().top >= get('erd-z-fit').getBoundingClientRect().bottom &&
                diagramCanvas.clientHeight > 0);
            const productPrice = d.querySelector('.qb-pick[data-entity-id="DBO.PRODUCT"][data-column="UnitPrice"]');
            if (productPrice)
                productPrice.click();
            const priceSQL = sql();
            const collapse = get('btn-qb-collapse');
            collapse.click();
            record('collapse frees space while retaining the Product pick', collapse.getAttribute('aria-expanded') === 'false' &&
                !get('qb-float-body').offsetHeight && priceSQL.includes('UnitPrice') && (productPrice === null || productPrice === void 0 ? void 0 : productPrice.checked) === true);
            collapse.click();
            record('expanding preserves the query and layout', collapse.getAttribute('aria-expanded') === 'true' &&
                sql() === priceSQL && positions() === originalPositions);
            get('btn-qb-clear').click();
            frame.style.width = '1280px';
            record('picking via checkbox works', pick('DBO.CUSTOMER', 'Email'));
            await wait(150);
            record('single-table SQL is generated', sql().indexOf('FROM [dbo].[Customer] AS customer;') >= 0, sql());
            record('status line summarizes the plan', (get('qb-status').textContent || '').indexOf('SQL updated') >= 0);
            record('export and download enable with picks', get('btn-qb-export').disabled === false &&
                get('btn-qb-download').disabled === false);
            /* Anchor clicks are stubbed: a real download would block headless. */
            var downloadNames = [];
            var realAnchorClick = body.HTMLAnchorElement.prototype.click;
            body.HTMLAnchorElement.prototype.click = function () {
                downloadNames.push(this.download);
            };
            get('btn-qb-export').click();
            record('export reports the file name', (get('qb-store-status').textContent || '').indexOf('Exported') >= 0, get('qb-store-status').textContent);
            get('btn-qb-download').click();
            body.HTMLAnchorElement.prototype.click = realAnchorClick;
            record('export and sql download produce named files', downloadNames.length === 2 &&
                downloadNames[0].indexOf('.json') >= 0 &&
                downloadNames[1].indexOf('.sql') >= 0, downloadNames);
            record('sql download reports the file name', (get('qb-store-status').textContent || '').indexOf('.sql') >= 0, get('qb-store-status').textContent);
            record('picked row and card badge update', !!d.querySelector('#erd-cards .erd-card[data-entity-id="DBO.CUSTOMER"] li.qb-picked') &&
                (d.querySelector('#erd-cards .erd-card[data-entity-id="DBO.CUSTOMER"] .erd-qbcount') ||
                    { textContent: '' }).textContent === '1 picked');
            record('picked-column chip renders', d.querySelectorAll('#qb-picks .qb-chip').length === 1);
            record('picking via row click works', rowPick('DBO.ORDERHEADER', 'PlacedAt'));
            await wait(250);
            record('declared FK join is emitted', sql().indexOf('LEFT JOIN [dbo].[OrderHeader] AS orderheader') >= 0, sql());
            const beforeTheme = sql(), beforeZoom = get('erd-zoom-val').textContent;
            const edge = d.querySelector('#erd-overlay path');
            const edgeColour = d.defaultView.getComputedStyle(edge).stroke;
            get('theme-toggle').click();
            record('theme recolours the same ERD relationships without losing picks or zoom', edge.isConnected && d.defaultView.getComputedStyle(edge).stroke !== edgeColour &&
                sql() === beforeTheme && get('erd-zoom-val').textContent === beforeZoom);
            get('theme-system').click();
            record('plan edge is highlighted on the diagram', await until(function () {
                return d.querySelectorAll('#erd-overlay path[stroke-width="3"]').length >= 1;
            }, POLL_TIMEOUT_MS));
            record('join card shows condition and explanation', (function () {
                var card = d.querySelector('#qb-plan-body .qb-join');
                return !!card && card.textContent.indexOf('OrderHeader.CustomerId') >= 0 &&
                    card.textContent.indexOf('references') >= 0;
            })());
            var joinSelect = d.querySelector('#qb-plan-body select[data-role="join-type"]');
            joinSelect.value = 'inner';
            joinSelect.dispatchEvent(new Event('change', { bubbles: true }));
            record('join type switch applies INNER', sql().indexOf('INNER JOIN [dbo].[OrderHeader] AS orderheader') >= 0, sql());
            await until(function () {
                return !!d.querySelector('#erd-overlay path[data-relationship]');
            }, POLL_TIMEOUT_MS);
            record('hovering a join card highlights its edge and endpoints', (function () {
                var card = d.querySelector('#qb-plan-body .qb-join[data-edge]');
                card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
                var lit = d.querySelectorAll('#erd-overlay path.qb-hover').length >= 1 &&
                    d.querySelectorAll('#erd-cards .erd-card.qb-hover-card').length === 2;
                card.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: d.body }));
                return lit && d.querySelectorAll('#erd-overlay path.qb-hover').length === 0;
            })());
            /* ---- SQL options ---- */
            get('qb-distinct').checked = true;
            get('qb-distinct').dispatchEvent(new Event('change'));
            record('distinct reaches the SQL', sql().indexOf('SELECT DISTINCT') >= 0);
            var limitSelect = get('qb-limit');
            limitSelect.value = '100';
            limitSelect.dispatchEvent(new Event('change'));
            record('row cap reaches the SQL', sql().indexOf('TOP 100') >= 0, sql());
            d.querySelector('#qb-picks .qb-chip-sort').click();
            record('sort cycles to ascending', sql().indexOf('ORDER BY') >= 0 && sql().indexOf(' ASC') >= 0, sql());
            d.querySelector('#qb-picks .qb-chip-sort').click();
            record('sort cycles to descending', sql().indexOf(' DESC') >= 0);
            d.querySelector('#qb-picks .qb-chip-sort').click();
            record('sort cycles off', sql().indexOf('ORDER BY') < 0);
            record('SQL is syntax highlighted', (d.querySelector('#qb-sql-out .sql-kw') || { textContent: '' }).textContent === 'SELECT' &&
                !!d.querySelector('#qb-sql-out .sql-ident') &&
                !!d.querySelector('#qb-sql-out .sql-comment'));
            /* ---- aggregates ---- */
            var chipAggs = d.querySelectorAll('#qb-picks .qb-chip-agg');
            record('chips expose an aggregate selector', chipAggs.length === 2);
            var targetAgg = chipAggs[1];
            targetAgg.value = 'count';
            targetAgg.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(120);
            record('aggregate renders a function and GROUP BY', sql().indexOf('COUNT(orderheader.[PlacedAt]) AS count_orderheader_placedat') >= 0 &&
                sql().indexOf('GROUP BY customer.[Email]') >= 0, sql());
            record('distinct is disabled and ignored with aggregates', get('qb-distinct').disabled === true &&
                sql().indexOf('SELECT DISTINCT') < 0);
            record('aggregate tip explains row multiplication', (d.querySelector('#qb-plan-body .qb-tip') || { textContent: '' })
                .textContent.indexOf('Aggregates collapse grouped rows') >= 0);
            var againAgg = d.querySelectorAll('#qb-picks .qb-chip-agg')[1];
            againAgg.value = 'count-distinct';
            againAgg.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(100);
            record('count distinct renders COUNT(DISTINCT ...)', sql().indexOf('COUNT(DISTINCT orderheader.[PlacedAt])') >= 0, sql());
            get('btn-qb-clear').click();
            await wait(80);
            record('clear resets aggregate selections', d.querySelectorAll('#qb-picks .qb-chip-agg').length === 0 &&
                get('qb-distinct').disabled === false);
            pick('DBO.CUSTOMER', 'Email');
            pick('DBO.ORDERHEADER', 'PlacedAt');
            await wait(120);
            /* ---- resize ---- */
            var queryWindow = get('qb-float');
            get('btn-qb-float').click();
            record('floating is optional and keeps the current query', body.getComputedStyle(queryWindow).position === 'absolute' &&
                sql().includes('Email') && sql().includes('PlacedAt'));
            /* Give the gesture room to grow at different browser/font metrics. */
            queryWindow.style.maxHeight = 'none';
            queryWindow.style.width = '400px';
            queryWindow.style.height = '320px';
            var floatRect = queryWindow.getBoundingClientRect();
            var grip = get('qb-resize');
            var gripRect = grip.getBoundingClientRect();
            grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0,
                clientX: gripRect.left, clientY: gripRect.top, pointerId: 7 }));
            grip.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0,
                clientX: gripRect.left + 90, clientY: gripRect.top + 70, pointerId: 7 }));
            grip.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 7 }));
            var grownRect = get('qb-float').getBoundingClientRect();
            record('pointer resize grows the window', grownRect.width > floatRect.width + 50 && grownRect.height > floatRect.height + 30, { before: { width: floatRect.width, height: floatRect.height },
                after: { width: grownRect.width, height: grownRect.height } });
            grip.focus();
            grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
            record('keyboard resize shrinks the window', get('qb-float').getBoundingClientRect().width < grownRect.width);
            for (let step = 0; step < 24; step++) {
                for (const key of ['ArrowDown', 'ArrowRight']) {
                    grip.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true }));
                }
            }
            const paneRect = get('view-erd-diagram').getBoundingClientRect();
            const finalGrip = grip.getBoundingClientRect();
            record('growing a floating builder keeps the resize grip inside the pane', finalGrip.width > 0 && finalGrip.right <= paneRect.right + 1 && finalGrip.bottom <= paneRect.bottom + 1);
            get('btn-qb-float').click();
            /* ---- disconnected problem and resolutions ---- */
            record('picking an unjoinable table works', pick('DBO.VORDERVALUE', 'OrderId'));
            await wait(250);
            record('problem card and coral ring appear', !!d.querySelector('#qb-plan-body .qb-problem') &&
                !!d.querySelector('#erd-cards .erd-card[data-entity-id="DBO.VORDERVALUE"].qb-problem-card'));
            record('unjoined picks stay out of the SQL', sql().indexOf('vordervalue') < 0, sql());
            record('teaching mode starts from the problem card', !!d.querySelector('#qb-plan-body [data-action="teach-click"]'));
            d.querySelector('#qb-plan-body [data-action="teach-click"]').click();
            record('teach banner shows', !!d.querySelector('#qb-plan-body .qb-teach-banner'));
            rowPick('DBO.CUSTOMER', 'Email');
            record('first taught column is marked', !!d.querySelector('#erd-cards li.qb-teach-first'));
            rowPick('DBO.VORDERVALUE', 'OrderId');
            await wait(200);
            record('taught join appears as not declared', sql().indexOf('ON customer.[Email] = vordervalue.[OrderId]') >= 0 &&
                sql().indexOf('taught join') >= 0, sql());
            record('taught join clears the problem', !d.querySelector('#qb-plan-body .qb-problem'));
            /* ---- self join ---- */
            get('btn-qb-clear').click();
            pick('DBO.CUSTOMER', 'DisplayName');
            pick('DBO.CUSTOMER', 'ReferredBy');
            await wait(150);
            get('btn-qb-teach').click();
            rowPick('DBO.CUSTOMER', 'ReferredBy');
            rowPick('DBO.CUSTOMER', 'CustomerId');
            await wait(200);
            record('self join adds a second alias', sql().indexOf('INNER JOIN [dbo].[Customer] AS customer_2') >= 0 &&
                sql().indexOf('ON customer.[ReferredBy] = customer_2.[CustomerId]') >= 0, sql());
            var copyBox = d.querySelector('#qb-plan-body input[data-role="copy-column"][data-column="DisplayName"]');
            record('self join lists picked columns for the second copy', !!copyBox);
            copyBox.checked = true;
            copyBox.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(150);
            record('copy columns route to the second alias', sql().indexOf('customer_2.[DisplayName]') >= 0 &&
                sql().indexOf('second copy, self join: DisplayName') >= 0, sql());
            /* ---- escape and clear ---- */
            get('btn-qb-teach').click();
            record('teach toggle is pressed', get('btn-qb-teach').getAttribute('aria-pressed') === 'true');
            d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            record('escape cancels teaching', get('btn-qb-teach').getAttribute('aria-pressed') === 'false');
            get('btn-qb-clear').click();
            record('clear resets picks and chips', d.querySelectorAll('#qb-picks .qb-chip').length === 0 &&
                sql().indexOf('Pick columns on the diagram') >= 0);
            /* ---- dialect, comments, copy state ---- */
            pick('DBO.CUSTOMER', 'Email');
            await wait(100);
            var dialectSelect = get('qb-dialect');
            dialectSelect.value = 'postgres';
            dialectSelect.dispatchEvent(new Event('change'));
            record('dialect switch requotes identifiers', sql().indexOf('"dbo"."Customer"') >= 0, sql());
            dialectSelect.value = 'tsql';
            dialectSelect.dispatchEvent(new Event('change'));
            get('qb-comments').checked = false;
            get('qb-comments').dispatchEvent(new Event('change'));
            record('comments toggle strips the provenance header', sql().indexOf('/*') < 0 && sql().indexOf('SELECT') === 0, sql());
            get('qb-comments').checked = true;
            get('qb-comments').dispatchEvent(new Event('change'));
            /* ---- find and only-used filter ---- */
            var findBox = get('erd-find');
            findBox.value = 'Email';
            findBox.dispatchEvent(new Event('input'));
            record('find matches columns and marks the rows', d.querySelectorAll('#erd-cards li.col-match').length >= 1 &&
                (get('erd-find-count').textContent || '').indexOf('column') >= 0);
            findBox.value = '';
            findBox.dispatchEvent(new Event('input'));
            record('find clears', d.querySelectorAll('#erd-cards li.col-match').length === 0);
            pick('DBO.ORDERHEADER', 'PlacedAt');
            await wait(150);
            var onlyUsedBox = get('qb-only-used');
            onlyUsedBox.checked = true;
            onlyUsedBox.dispatchEvent(new Event('change'));
            var productCard = d.querySelector('#erd-cards .erd-card[data-entity-id="DBO.PRODUCT"]');
            record('only-used filter hides unused tables', !!productCard && productCard.offsetParent === null);
            record('only-used filter keeps query tables', d.querySelector('#erd-cards .erd-card[data-entity-id="DBO.CUSTOMER"]')
                .offsetParent !== null);
            onlyUsedBox.checked = false;
            onlyUsedBox.dispatchEvent(new Event('change'));
            record('only-used filter restores tables', !!productCard && productCard.offsetParent !== null);
            /* ---- query file import ---- */
            var importPayload = JSON.stringify({
                format: 'sql-cartographer-erd-query', version: 1, fingerprint: 'stale-hash',
                name: 'imported smoke',
                selections: [
                    { entityId: 'DBO.CUSTOMER', column: 'Email' },
                    { entityId: 'DBO.ORDERHEADER', column: 'PlacedAt' }
                ],
                manual: [], cross: [], excluded: [], joinTypes: {}, pathChoices: {},
                options: { dialect: 'postgres', comments: true, distinct: true, rowLimit: 0,
                    onlyUsed: false, sorts: [] }
            });
            var importFile = new File([importPayload], 'query.json', { type: 'application/json' });
            var transfer = new DataTransfer();
            transfer.items.add(importFile);
            var fileInput = get('qb-query-file');
            fileInput.files = transfer.files;
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            await until(function () {
                return get('qb-query-name').value === 'imported smoke';
            }, POLL_TIMEOUT_MS);
            record('importing a query file applies picks and options', get('qb-query-name').value === 'imported smoke' &&
                get('qb-dialect').value === 'postgres' &&
                sql().indexOf('"dbo"."Customer"') >= 0 &&
                sql().indexOf('SELECT DISTINCT') >= 0 &&
                sql().indexOf('TOP') < 0 && sql().indexOf('LIMIT') < 0, sql());
            record('importing a stale file reports pruning and schema change', (get('qb-store-status').textContent || '').indexOf('schema changed') >= 0, get('qb-store-status').textContent);
            /* ---- browser save, restore, forget ---- */
            get('btn-qb-clear').click();
            pick('DBO.CUSTOMER', 'Email');
            pick('DBO.ORDERHEADER', 'PlacedAt');
            await wait(120);
            get('btn-qb-save').click();
            record('saving to the browser reports success', (get('qb-store-status').textContent || '').indexOf('saved to this browser') >= 0, get('qb-store-status').textContent);
            get('btn-qb-clear').click();
            record('restore becomes available after saving', get('btn-qb-restore').disabled === false);
            get('btn-qb-restore').click();
            await until(function () {
                return d.querySelectorAll('#qb-picks .qb-chip').length === 2 &&
                    sql().indexOf('JOIN "dbo"."OrderHeader" AS orderheader') >= 0;
            }, POLL_TIMEOUT_MS);
            record('restoring brings back picks and SQL', (get('qb-store-status').textContent || '').indexOf('Restored') >= 0 &&
                d.querySelectorAll('#qb-picks .qb-chip').length === 2, get('qb-store-status').textContent);
            get('btn-qb-forget').click();
            record('forget clears the saved query', (get('qb-store-status').textContent || '').indexOf('forgotten') >= 0 &&
                get('btn-qb-restore').disabled === true, get('qb-store-status').textContent);
            get('btn-qb-save').click();
            get('btn-qb-clear').click();
            get('btn-qb-close').click();
            get('btn-erd-query').click();
            await wait(250);
            record('activation hints at a saved query', (get('qb-store-status').textContent || '').indexOf('Restore saved') >= 0, get('qb-store-status').textContent);
            get('btn-qb-restore').click();
            await until(function () {
                return d.querySelectorAll('#qb-picks .qb-chip').length === 2;
            }, POLL_TIMEOUT_MS);
            get('btn-qb-forget').click();
            /* ---- close and reopen ---- */
            get('btn-qb-close').click();
            await wait(200);
            record('closing resets mode, cards, and compact', get('qb-float').hidden === true &&
                get('btn-erd-query').getAttribute('aria-pressed') === 'false' &&
                d.querySelectorAll('#erd-cards input.qb-pick').length === 0 &&
                get('erd-compact').disabled === false);
            get('btn-erd-query').click();
            await wait(200);
            record('reopening keeps picks and rebuilds SQL', d.querySelectorAll('#qb-picks .qb-chip').length === 2 &&
                sql().indexOf('ORDER') < 0 && sql().indexOf('FROM') >= 0, sql());
            get('erd-sql').value = 'CREATE TABLE dbo.broken (id INT,';
            get('erd-sql').dispatchEvent(new Event('input'));
            get('btn-erd-draw').click();
            var schemaDiagnostics = Array.prototype.slice.call(d.querySelectorAll('#erd-diagnostic-list li'));
            record('schema diagnostics retain code, severity, and scope', !get('erd-diagnostics').hidden && schemaDiagnostics.length > 0 &&
                schemaDiagnostics.every(function (row) {
                    return !!row.dataset.severity && !!row.dataset.code && !!row.dataset.scope;
                }), schemaDiagnostics.map(function (row) { return row.outerHTML.slice(0, 200); }));
            var diagnosticSource = d.querySelector('#erd-diagnostic-list button[data-action="source"]');
            if (diagnosticSource)
                diagnosticSource.click();
            record('a schema diagnostic selects its DDL source span', !!diagnosticSource && get('erd-sql').selectionEnd > get('erd-sql').selectionStart &&
                get('erd-sql').selectionEnd <= get('erd-sql').value.length);
            var ddlBeforeLesson = 'CREATE TABLE dbo.keep_me (id INT PRIMARY KEY);';
            get('erd-sql').value = ddlBeforeLesson;
            get('erd-sql').dispatchEvent(new Event('input'));
            get('guided-lesson-menu').querySelector('[data-guided-lesson="schema-join"]').click();
            var lessonDialog = get('lesson-confirm');
            var lessonPrompted = lessonDialog.open;
            get('lesson-confirm-cancel').click();
            record('cancelling the schema lesson preserves DDL', lessonPrompted && get('erd-sql').value === ddlBeforeLesson &&
                get('guided-lesson-panel').hidden, { lessonPrompted: lessonPrompted, value: get('erd-sql').value,
                panelHidden: get('guided-lesson-panel').hidden });
            get('btn-erd-sample').click();
            var samplePrompted = lessonDialog.open;
            get('lesson-confirm-cancel').click();
            record('the existing schema sample asks before replacing DDL', samplePrompted && get('erd-sql').value === ddlBeforeLesson);
            get('guided-lesson-menu').querySelector('[data-guided-lesson="schema-join"]').click();
            get('lesson-confirm-apply').click();
            record('the schema lesson explains a declared three-table join', !get('guided-lesson-panel').hidden &&
                get('guided-lesson-steps').children.length === 3 &&
                /Customer|OrderHeader|OrderLine/.test(get('erd-sql').value) &&
                get('erd-tables').textContent === '3', { tables: get('erd-tables').textContent, source: get('erd-sql').value.slice(0, 100),
                dialogOpen: lessonDialog.open, panelHidden: get('guided-lesson-panel').hidden });
            get('btn-qb-clear').click();
            if (get('qb-distinct').checked)
                get('qb-distinct').click();
            get('qb-limit').value = '0';
            get('qb-limit').dispatchEvent(new Event('change'));
            pick('DBO.CUSTOMER', 'CustomerId');
            pick('DBO.ORDERHEADER', 'OrderId');
            var beforeReview = sql();
            var review = get('qb-review'), expectation = get('qb-expectation');
            review.open = true;
            await until(function () { return !get('qb-review-choice').hidden; }, POLL_TIMEOUT_MS);
            function expectRows(value) {
                expectation.value = value;
                expectation.dispatchEvent(new Event('change'));
            }
            function riskCount() { return review.querySelectorAll('.risk').length; }
            record('row review starts without a business expectation', !expectation.value && !riskCount() && beforeReview.includes('LEFT JOIN'), beforeReview);
            expectRows('exactly');
            record('reviewing LEFT preserves SQL, flags repetition and replaces the DISTINCT tip', sql() === beforeReview && riskCount() === 1 && !!review.querySelector('[data-rule="repetition"].risk') &&
                !d.querySelector('[data-action="set-distinct"]'), review.textContent);
            var joinSelector = get('qb-plan-body').querySelector('[data-role="join-type"]');
            joinSelector.value = 'inner';
            joinSelector.dispatchEvent(new Event('change', { bubbles: true }));
            record('INNER exposes loss and repetition', riskCount() === 2, review.textContent);
            expectRows('at-most');
            record('at most allows loss but still flags repetition', riskCount() === 1 &&
                !!review.querySelector('[data-rule="repetition"].risk'), review.textContent);
            var sourceButton = review.querySelector('[data-evidence="0"]');
            sourceButton.click();
            var editor = get('erd-sql');
            record('join evidence selects the declared FK in the DDL', editor.value.slice(editor.selectionStart, editor.selectionEnd).includes('FK_Order_Customer'));
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            record('Escape returns to the evidence button', d.activeElement === sourceButton);
            get('qb-distinct').click();
            record('distinct withholds the row assessment', !riskCount() && review.textContent.includes('Outside this check'));
            get('qb-distinct').click();
            get('btn-qb-save').click();
            get('btn-qb-restore').click();
            record('saved query does not restore row intent', !expectation.value && !riskCount());
            get('btn-qb-forget').click();
            expectRows('exactly');
            frame.style.width = '720px';
            var builderBounds = get('qb-float').getBoundingClientRect();
            var diagramBounds = get('erd-canvas').getBoundingClientRect();
            record('narrow builder keeps diagram picks reachable above the review', builderBounds.top >= diagramBounds.bottom && diagramBounds.height > 0 &&
                review.scrollWidth <= review.clientWidth);
            frame.style.width = '1280px';
            findBox.value = 'id';
            findBox.dispatchEvent(new Event('input'));
            record('find has live matches before a large edit', !!d.querySelector('#erd-cards .match'));
            editor.value += ' '.repeat(100001);
            editor.dispatchEvent(new Event('input'));
            record('paused large input clears Find before refresh', !d.querySelector('#erd-cards .match') && get('erd-find-count').textContent.includes('Refresh'));
            findBox.value = '';
            findBox.dispatchEvent(new Event('input'));
            record('paused large input immediately invalidates join evidence', !review.querySelector('[data-evidence]') && !riskCount() && review.textContent.includes('Refresh'));
            get('btn-qb-clear').click();
            record('clearing the builder resets review state', !expectation.value && review.hidden);
            get('guided-lesson-menu').querySelector('[data-guided-lesson="student-fees"]').click();
            get('lesson-confirm-apply').click();
            pick('STUDENT', 'id');
            pick('STUDENT', 'name');
            pick('STUDENT', 'fee');
            pick('GUARDIAN', 'id');
            review.open = true;
            joinSelector = get('qb-plan-body').querySelector('[data-role="join-type"]');
            joinSelector.value = 'inner';
            joinSelector.dispatchEvent(new Event('change', { bubbles: true }));
            expectRows('exactly');
            var originalQuery = sql();
            review.querySelector('[data-action="example"]').click();
            var example = get('join-example');
            record('synthetic lesson keeps equal totals and links both repeated records', example.open && example.textContent.includes('15,000 → 15,000') && example.querySelectorAll('tr.linked').length === 5);
            example.querySelectorAll('.example-sources button')[1].click();
            record('a missing key has an annotation and no output row', example.querySelector('.example-detail').textContent.includes('0 result rows (missing)') &&
                example.querySelectorAll('tr.linked').length === 1 && example.querySelectorAll('tbody tr').length === 9);
            example.querySelectorAll('.example-summary button')[1].click();
            record('smaller fixture retains the failure without changing SQL', example.textContent.includes('10,000 → 10,000') && originalQuery === sql());
            example.close();
            editor.value += '\nCREATE TABLE Payment(id INT NOT NULL PRIMARY KEY,student_id INT NOT NULL REFERENCES Student(id));';
            get('btn-erd-draw').click();
            pick('PAYMENT', 'id');
            expectRows('exactly');
            var startExample = review.querySelector('[data-action="example"]');
            startExample.click();
            record('sibling search yields to allow cancellation', example.open && example.textContent.includes('Close to cancel'));
            example.close();
            startExample.click();
            await until(function () { return !!example.querySelector('.example-metrics'); }, POLL_TIMEOUT_MS);
            record('new search after cancellation shows only the current six-row case', example.querySelectorAll('.example-metrics').length === 1 && example.textContent.includes('1 → 6') &&
                example.querySelectorAll('tr.linked').length === 12, example.textContent);
            example.close();
            get('btn-qb-clear').click();
            var baseline = 'CREATE TABLE dbo.Student (Id INT, Fee INT); CREATE TABLE archive.Student (Id INT, Fee INT);';
            var compareButton = get('btn-compare'), comparison = get('compare-dialog'), draft = get('compare-after');
            var compareRun = get('compare-run'), compareRows = get('compare-results'), compareStatus = get('compare-status');
            function reviseDraft(text) {
                draft.value = text;
                draft.dispatchEvent(new Event('input'));
            }
            function confirmScope() {
                if (!get('compare-scope').checked)
                    get('compare-scope').click();
            }
            async function compareDraft() {
                confirmScope();
                compareRun.click();
                await until(function () { return !compareRun.hidden; }, POLL_TIMEOUT_MS);
            }
            var filterResults = get('compare-filter');
            var parentDDL = 'CREATE TABLE dbo.Student (SchoolId INT, Id INT, PRIMARY KEY (SchoolId, Id), UNIQUE (Id, SchoolId));';
            var reference = 'CONSTRAINT FK_Student FOREIGN KEY (SchoolId, StudentId) REFERENCES dbo.Student (SchoolId, Id)';
            var childDDL = 'CREATE TABLE dbo.Fee (SchoolId INT, StudentId INT, ' + reference + ');';
            editor.value = parentDDL + '\n' + childDDL;
            get('btn-erd-draw').click();
            compareButton.click();
            var updated = reference.replace('Student (SchoolId, Id)', 'Student (Id, SchoolId)') + ' ON DELETE CASCADE';
            reviseDraft(editor.value.replace(reference, updated));
            await compareDraft();
            record('composite FK edit groups column pairs and action', compareRows.textContent.includes('Column pairs, ON DELETE') &&
                get('compare-key-totals').textContent.includes('1 modified') && compareRows.querySelectorAll('button').length === 1);
            filterResults.value = 'FK_Student';
            filterResults.dispatchEvent(new Event('input'));
            var fkRow = compareRows.querySelector('button');
            fkRow.click();
            record('FK evidence reads the original declaration and target order on each side', get('compare-old').querySelector('mark').textContent === reference && get('compare-new').querySelector('mark').textContent === updated &&
                get('compare-old-note').textContent.includes('SchoolId → SchoolId') && get('compare-new-note').textContent.includes('SchoolId → Id') &&
                get('compare-new-note').textContent.includes('ON DELETE CASCADE'));
            get('compare-return').click();
            record('key review returns to the filtered row', d.activeElement === fkRow && filterResults.value === 'FK_Student');
            reviseDraft(editor.value.replace(', ' + reference, ''));
            await compareDraft();
            record('missing FK needs independent coverage', compareRows.textContent.includes('Confirm the After key') &&
                !get('compare-key-totals').textContent.includes('1 removed'));
            get('compare-right-keys').click();
            await compareDraft();
            record('confirmed key removal contributes one key and no column change', get('compare-key-totals').textContent.includes('1 removed') && compareStatus.textContent.includes('0 removed'));
            reviseDraft(editor.value + 'CREATE INDEX IX_Fee ON dbo.Fee (StudentId) WHERE StudentId > 0;');
            await compareDraft();
            record('an unsupported index resets confirmation and explains the gap', !get('compare-right-keys').checked &&
                compareRows.textContent.includes('Filtered index') && compareRows.textContent.includes('Unverified'));
            get('compare-discard').click();
            get('compare-close').click();
            editor.value = baseline;
            get('btn-erd-draw').click();
            pick('DBO.STUDENT', 'Fee');
            var beforeImpact = sql();
            compareButton.focus();
            compareButton.click();
            record('schema comparison opens an isolated tab-local draft', comparison.open && get('compare-before').readOnly &&
                get('compare-before').value === baseline && !draft.value && compareRun.disabled && !get('compare-left').checked);
            reviseDraft(baseline.replace('Fee', 'Tuition'));
            record('scope is explicit and the diagram stays unchanged', compareRun.disabled && editor.value === baseline);
            get('compare-left').click();
            await compareDraft();
            record('unchecked After coverage withholds removals only', compareStatus.textContent.includes('1 added · 0 removed') &&
                compareRows.textContent.includes('Only in Before'));
            get('compare-right').click();
            record('coverage changes invalidate old evidence immediately', !compareRows.children.length);
            await compareDraft();
            var removedRow = compareRows.querySelector('button');
            record('school comparison pairs two tables without assuming a rename', compareStatus.textContent.includes('2 matched tables · 3 retained · 1 added · 1 removed') &&
                compareRows.querySelectorAll('button').length === 2 && compareRows.querySelectorAll('details[open]').length === 1);
            removedRow.click();
            record('removal highlights only the exact Before token and opposite matched table', get('compare-object').textContent.includes('Removed') &&
                get('compare-old').querySelector('mark').textContent === 'Fee' && !get('compare-new').querySelector('mark') &&
                get('compare-new-note').textContent.includes('No Fee') && !get('compare-new').textContent.includes('archive'));
            comparison.dispatchEvent(new Event('cancel', { cancelable: true }));
            record('escape from evidence restores row focus', comparison.open && d.activeElement === removedRow);
            compareRows.querySelectorAll('button')[1].click();
            record('addition reverses the evidence direction', get('compare-object').textContent.includes('Added') &&
                get('compare-new').querySelector('mark').textContent === 'Tuition' &&
                !get('compare-old').querySelector('mark'));
            get('compare-return').click();
            var renames = get('compare-renames');
            function decision(action, index = 0) {
                return renames.querySelectorAll('button[data-action="' + action + '"]')[index];
            }
            async function decide(action, index = 0) {
                decision(action, index).click();
                await until(function () { return !compareRun.hidden; }, POLL_TIMEOUT_MS);
            }
            renames.open = true;
            decision('choose').click();
            var staleConfirmation = decision('confirm');
            record('the rename preview preserves both column declarations before deciding', renames.querySelectorAll('pre').length === 2 && renames.querySelector('pre').textContent === 'Fee INT' &&
                renames.querySelectorAll('pre')[1].textContent === 'Tuition INT' && d.activeElement === staleConfirmation);
            await decide('confirm');
            record('a human confirmation replaces two presence rows without changing SQL', compareRows.querySelectorAll('button').length === 1 && compareRows.textContent.includes('Fee → Tuition') &&
                compareStatus.textContent.includes('0 added · 0 removed · 1 confirmed column rename') &&
                d.activeElement === decision('undo') && sql() === beforeImpact && editor.value === baseline);
            compareRows.querySelector('button').click();
            record('mapped evidence highlights both exact names', get('compare-old').querySelector('mark').textContent === 'Fee' &&
                get('compare-new').querySelector('mark').textContent === 'Tuition');
            get('compare-impact').click();
            record('one modal owns the confirmed comparison operation', !comparison.open && get('impact-dialog').open &&
                get('impact-name').value === 'Tuition' && get('impact-confirm').checked && get('impact-subject').disabled &&
                get('impact-dialect').disabled && get('impact-selected').textContent.includes('Selected change only'));
            get('impact-back').click();
            record('return preserves the confirmed mapping and focus', comparison.open && !get('impact-dialog').open &&
                d.activeElement === compareRows.querySelector('button') && !!decision('undo'));
            await decide('undo');
            record('undo disconnects the previous impact summary', !get('compare-attached').textContent);
            record('undo restores the original pair and keyboard focus', compareRows.querySelectorAll('button').length === 2 &&
                compareStatus.textContent.includes('1 added · 1 removed') && d.activeElement === decision('choose'));
            reviseDraft(baseline.replace('Fee INT', 'Tuition INT, Charge INT'));
            get('compare-right').click();
            await compareDraft();
            renames.open = true;
            record('competing candidates stay available for review', !!decision('choose', 1) && !decision('confirm') &&
                compareStatus.textContent.includes('2 added · 1 removed'));
            decision('choose').click();
            await decide('reject');
            record('reject dismisses only one candidate', !decision('choose', 1) && decision('choose').textContent.includes('Tuition') &&
                d.activeElement === decision('choose') && compareStatus.textContent.includes('2 added · 1 removed'));
            await decide('undo');
            record('undo rejection restores competing candidates', !!decision('choose', 1));
            decision('choose', 1).click();
            await decide('confirm');
            get('compare-right').click();
            record('coverage invalidates the decision and all evidence', renames.hidden && !renames.children.length && !compareRows.children.length);
            reviseDraft(baseline.replace('Fee INT', 'Tuition BIGINT'));
            get('compare-right').click();
            await compareDraft();
            renames.open = true;
            staleConfirmation.click();
            record('a previous callback cannot apply to revised declarations', decision('choose').textContent.includes('Manual choice') &&
                !compareRun.hidden && compareStatus.textContent.includes('1 added · 1 removed'));
            decision('choose').click();
            await decide('confirm');
            record('manual pairing preserves independent attribute changes', compareRows.textContent.includes('Fee → Tuition · Type') &&
                get('compare-totals').textContent.includes('1 modified'));
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            record('selected rename excludes the simultaneous type edit', get('impact-selected').textContent.includes('Type'));
            get('impact-back').click();
            compareRun.click();
            reviseDraft(baseline.replace('Fee INT', 'Tuition SMALLINT'));
            await wait(0);
            record('a pending comparison cannot reapply decisions to a new revision', !compareRows.children.length && !renames.children.length && compareRun.disabled);
            get('compare-right').click();
            await compareDraft();
            renames.open = true;
            decision('choose').click();
            await decide('confirm');
            get('compare-scope').click();
            record('scope changes clear confirmations', renames.hidden && !compareRows.children.length);
            var pupil = baseline.replace('dbo.Student', 'dbo.Pupil').replace('Fee', 'Tuition');
            reviseDraft(pupil);
            get('compare-right').click();
            for (const side of ['left', 'right']) {
                get('compare-' + side + '-schemas').value = 'dbo';
                get('compare-' + side + '-schemas').dispatchEvent(new Event('input'));
            }
            await compareDraft();
            renames.open = true;
            decision('choose').click();
            await decide('confirm');
            record('a confirmed table enables its child pairing', compareStatus.textContent.includes('1 confirmed table rename') &&
                decision('choose').textContent.includes('dbo.Pupil.Tuition'));
            decision('choose').click();
            await decide('confirm');
            await decide('remove');
            record('removing a parent removes dependent decisions', !decision('remove') &&
                get('compare-totals').textContent.includes('Tables · 1 added · 1 removed'));
            await decide('undo');
            record('undo restores the parent and dependent decision', !!decision('remove', 1) &&
                compareStatus.textContent.includes('1 confirmed column rename') && compareStatus.textContent.includes('1 confirmed table rename'));
            get('compare-profile').value = 'postgres';
            get('compare-profile').dispatchEvent(new Event('change'));
            record('profile changes clear decisions and their evidence', !renames.children.length &&
                !compareRows.children.length && !get('compare-old').textContent && !get('compare-new').textContent);
            get('compare-profile').value = 'tsql';
            get('compare-profile').dispatchEvent(new Event('change'));
            get('compare-left').click();
            reviseDraft(baseline.replace('Fee', 'Tuition'));
            get('compare-right').click();
            await compareDraft();
            get('compare-close').click();
            record('comparison preserves query and restores its opener', !comparison.open && d.activeElement === compareButton &&
                sql() === beforeImpact && editor.value === baseline);
            compareButton.click();
            record('the draft survives closing with unchanged Before', draft.value.includes('Tuition'));
            compareRun.click();
            get('compare-cancel').click();
            record('cancel leaves no navigable comparison', !compareRows.children.length && compareStatus.textContent.includes('Cancelled'));
            compareRun.click();
            reviseDraft(baseline + ' DROP TABLE dbo.Student;');
            await compareDraft();
            record('replacing the draft blocks a skipped migration and discards the prior result', !compareRows.children.length && compareStatus.textContent.includes('Migration scripts'));
            reviseDraft(baseline.replace('Fee INT', 'Fee BIGINT'));
            await compareDraft();
            record('type-only edits get a limited name verdict', compareStatus.textContent.includes('No column name differences'));
            record('the same name still exposes a type change', compareRows.textContent.includes('Fee · Type') &&
                get('compare-totals').textContent.includes('1 modified'));
            reviseDraft('CREATE TABLE dbo.Student (Id INT, Fee DECIMAL(12,2) NOT NULL);');
            await compareDraft();
            record('the missing archive is unverified without an inventory', compareRows.textContent.includes('Only in Before') &&
                !compareRows.textContent.includes('Table removed'));
            var inventory = get('compare-right-schemas');
            inventory.value = 'archive';
            inventory.dispatchEvent(new Event('input'));
            record('inventory edits invalidate results and filtering', !compareRows.children.length && get('compare-filter').hidden);
            await compareDraft();
            var totals = get('compare-totals').textContent;
            record('table removals count once and exclude nested columns', totals.includes('Tables · 0 added · 1 removed') && totals.includes('1 modified · 4 attribute changes') &&
                compareStatus.textContent.includes('0 added · 0 removed'), totals);
            compareRows.querySelector('button').click();
            record('a removed table reveals the declaration and inventory evidence', get('compare-old').textContent.includes('archive.Student') && get('compare-new').textContent.includes('confirmed for archive'));
            get('compare-return').click();
            filterResults.value = 'Fee';
            filterResults.dispatchEvent(new Event('input'));
            record('filtered rows retain whole review counts', compareRows.querySelectorAll('button').length === 1 &&
                get('compare-totals').textContent === totals);
            compareRows.querySelector('button').click();
            var factButtons = get('compare-facts').querySelectorAll('button');
            record('type evidence points to the precise declared family', factButtons.length === 4 && get('compare-old').querySelector('mark').textContent === 'INT' &&
                get('compare-new').querySelector('mark').textContent === 'DECIMAL');
            factButtons[3].click();
            record('facet controls switch the highlighted clause', factButtons[3].getAttribute('aria-pressed') === 'true' &&
                get('compare-old-note').textContent.includes('Nullability unspecified') &&
                get('compare-old').querySelector('mark').textContent === 'Fee INT' &&
                get('compare-new').querySelector('mark').textContent === 'NOT NULL');
            get('compare-return').click();
            record('return retains the filtered selection', filterResults.value === 'Fee' && d.activeElement === compareRows.querySelector('button'));
            for (const profileName of ['postgres', 'db2', 'sqlite', 'tsql']) {
                var dialectPicker = get('compare-profile');
                dialectPicker.value = profileName;
                dialectPicker.dispatchEvent(new Event('change'));
                record(profileName + ' clears stale coverage and comparison results', !compareRows.children.length &&
                    !inventory.value && !get('compare-scope').checked && !get('compare-left').checked);
                reviseDraft(baseline.replace('Fee INT', 'Fee INT DEFAULT 2'));
                await compareDraft();
                record(profileName + ' checks literal default changes', compareRows.textContent.includes('Default'));
            }
            get('compare-discard').click();
            record('discard clears results and leaves Before intact', !draft.value && !compareRows.children.length && editor.value === baseline);
            function loadAfter(read) {
                var source = new body.File([], 'school.sql'), files = new body.DataTransfer();
                source.text = read;
                files.items.add(source);
                get('compare-file').files = files.files;
                get('compare-file').dispatchEvent(new Event('change'));
            }
            var reads = 0;
            loadAfter(function () {
                return ++reads === 1 ? Promise.reject(new Error('unreadable test input')) : Promise.resolve(baseline);
            });
            await until(function () { return !get('compare-retry').hidden; }, POLL_TIMEOUT_MS);
            get('compare-retry').click();
            await until(function () { return draft.value === baseline; }, POLL_TIMEOUT_MS);
            record('retry loads just the local After draft', reads === 2 && draft.value === baseline &&
                !get('compare-scope').checked && editor.value === baseline);
            get('compare-discard').click();
            var finishOldRead;
            loadAfter(function () { return new Promise(function (resolve) { finishOldRead = resolve; }); });
            loadAfter(function () { return Promise.resolve(baseline.replace('Fee', 'Tuition')); });
            await until(function () { return draft.value.includes('Tuition'); }, POLL_TIMEOUT_MS);
            finishOldRead(baseline);
            await wait(0);
            record('same-name imports ignore late reads', draft.value.includes('Tuition'));
            get('compare-discard').click();
            loadAfter(function () { return new Promise(function (resolve) { finishOldRead = resolve; }); });
            reviseDraft(baseline);
            finishOldRead('stale');
            await wait(0);
            record('editing during import keeps typed input', draft.value === baseline);
            get('compare-discard').click();
            get('compare-close').click();
            get('btn-qb-close').click();
            d.querySelector('.erd-card[data-entity-id="DBO.STUDENT"]').click();
            compareButton.click();
            d.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            record('Escape during modal focus changes leaves the selected diagram card intact', !!d.querySelector('.erd-card.focus[data-entity-id="DBO.STUDENT"]'));
            get('compare-close').click();
            get('impact-column').value = 'Fee';
            get('btn-impact').click();
            var impactDialog = get('impact-dialog'), consumer = get('impact-sql'), check = get('impact-run');
            record('impact starts with an empty, local review', impactDialog.open && check.disabled &&
                get('impact-target').textContent === 'dbo.Student.Fee' && get('impact-status').textContent.includes('No consumer'));
            function pasteConsumer(text) {
                consumer.value = text;
                consumer.dispatchEvent(new Event('input'));
            }
            var projection = 'SELECT s.Fee, s.[Fee] AS Total FROM dbo.Student s;';
            pasteConsumer(projection + ' SELECT Fee FROM archive.Student; EXEC(@sql);');
            check.click();
            await until(function () { return !!d.querySelector('.impact-use'); }, POLL_TIMEOUT_MS);
            record('impact groups two references and excludes archive', get('impact-status').textContent.includes('1 direct statement · 2 references · 1 unknown'), get('impact-status').textContent);
            get('impact-drop').click();
            await until(function () { return !!d.querySelector('.impact-loss'); }, POLL_TIMEOUT_MS);
            var locationButton = d.querySelectorAll('.impact-loss button')[1];
            locationButton.click();
            record('second projection opens the original bracketed token', d.querySelector('#impact-evidence mark').textContent === '[Fee]' &&
                d.querySelector('#impact-evidence pre').textContent === consumer.value);
            get('impact-return').click();
            record('back keeps selections and focus', d.activeElement === locationButton && editor.value === baseline);
            pasteConsumer(projection.repeat(100));
            check.click();
            get('impact-cancel').click();
            record('cancel discards results', !get('impact-results').children.length && get('impact-status').textContent.includes('cancelled'));
            check.click();
            pasteConsumer('SELECT Id FROM dbo.Student;');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('an old job cannot replace a new negative result', !d.querySelector('.impact-loss') &&
                get('impact-status').textContent.includes('No established'));
            var subject = get('impact-subject');
            subject.value = 'table';
            subject.dispatchEvent(new Event('change'));
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('an empty column result is rechecked on switching to the table', !!d.querySelector('.impact-loss') && get('impact-status').textContent.includes('1 direct statement'));
            subject.value = 'column';
            subject.dispatchEvent(new Event('change'));
            get('impact-clear').click();
            var attempt = 0;
            var retryFile = new body.File([], 'fees.sql');
            retryFile.text = function () {
                return ++attempt === 1 ? Promise.reject(new Error('unreadable fixture')) : Promise.resolve(projection);
            };
            var impactTransfer = new body.DataTransfer();
            impactTransfer.items.add(retryFile);
            get('impact-files').files = impactTransfer.files;
            get('impact-files').dispatchEvent(new Event('change'));
            await until(function () { return get('impact-sources').textContent.includes('Retry'); }, POLL_TIMEOUT_MS);
            record('unreadable SQL prevents an empty success', check.disabled && get('impact-sources').textContent.includes('Failed'));
            get('impact-sources').querySelector('button').click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            check.click();
            await until(function () { return !!d.querySelector('.impact-loss'); }, POLL_TIMEOUT_MS);
            record('retry recovers evidence for the same source', attempt === 2 && get('impact-results').textContent.includes('fees.sql'));
            get('impact-sources').querySelector('button').click();
            record('removing an attachment removes its findings', !get('impact-results').children.length && check.disabled);
            pasteConsumer('SELECT COUNT(*) FROM dbo.Student; SELECT Id FROM dbo.Student WHERE Fee>0;');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('column review shows the filter and excludes count star', get('impact-status').textContent.includes('1 direct statement') && get('impact-results').textContent.includes('Filter'));
            subject.value = 'table';
            subject.dispatchEvent(new Event('change'));
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('switching to a table includes existence reads and retains the proposal', get('impact-drop').textContent === 'Drop table' && get('impact-status').textContent.includes('2 direct statements') &&
                get('impact-target').textContent === 'dbo.Student' && !!d.querySelector('.impact-loss'));
            subject.value = 'column';
            subject.dispatchEvent(new Event('change'));
            pasteConsumer('UPDATE dbo.Pupil SET Fee=Fee+1; INSERT dbo.Student VALUES (1,0);');
            var cat = get('impact-catalogue');
            cat.value = 'dbo.Student TABLE dbo.Pupil';
            cat.dispatchEvent(new Event('input'));
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('catalogue provenance, assignment and positional risk are visible', get('impact-results').textContent.includes('Catalogue synonym dbo.Pupil') &&
                get('impact-results').textContent.includes('Assignment input') && !!d.querySelector('.impact-warning'));
            get('impact-cat-clear').click();
            record('catalogue removal invalidates all previous evidence', !get('impact-results').children.length);
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('detached synonym reverts to unknown', !d.querySelector('.impact-loss') && get('impact-status').textContent.includes('1 unknown'));
            get('impact-clear').click();
            pasteConsumer('SELECT Amount FROM dbo.vFees; SELECT Fee FROM archive.Student; EXEC(@sql);');
            var sqlFiles = new body.DataTransfer(), reports = new body.DataTransfer();
            sqlFiles.items.add(new body.File(['CREATE VIEW dbo.vFees AS SELECT Fee AS Amount FROM dbo.Student;'], 'fees.sql'));
            sqlFiles.items.add(new body.File(['CREATE PROC dbo.SetFee AS BEGIN UPDATE dbo.Student SET Fee=1; END;'], 'update.sql'));
            var commandXml = '<CommandText>  SELECT Amount FROM dbo.vFees WHERE Amount &gt; 1 </CommandText>';
            var reportText = '<Report Name="Fees"><DataSources><DataSource Name="School"><ConnectionProperties>' +
                '<DataProvider>SQL</DataProvider></ConnectionProperties></DataSource></DataSources>' +
                '<DataSets><DataSet Name="FeeList"><Query><DataSourceName>School</DataSourceName>' +
                commandXml + '</Query></DataSet></DataSets></Report>';
            reports.items.add(new body.File([reportText], 'fees.rdl'));
            get('impact-files').files = sqlFiles.files;
            get('impact-files').dispatchEvent(new Event('change'));
            get('impact-reports').files = reports.files;
            get('impact-reports').dispatchEvent(new Event('change'));
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('RDL scope must be confirmed separately', get('impact-results').textContent.includes('Confirm that this report') &&
                d.querySelectorAll('.impact-downstream').length === 1);
            d.querySelector('#impact-sources input').click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            var findings = get('impact-results');
            record('school drop groups two direct consumers, three downstream and one unknown', findings.querySelectorAll('.impact-loss').length === 2 && findings.querySelectorAll('.impact-downstream').length === 3 &&
                get('impact-status').textContent.includes('3 downstream · 1 unknown') && findings.textContent.includes('Fees report'), get('impact-status').textContent);
            var trace = d.querySelectorAll('.impact-downstream .impact-path')[2];
            trace.open = true;
            await until(function () { return !!trace.querySelector('ol'); }, POLL_TIMEOUT_MS);
            var hops = trace.querySelectorAll('li');
            record('report trace links view, dataset and owner in order', hops.length === 3 &&
                hops[0].textContent.includes('Output · Amount') && hops[1].textContent.includes('FeeList') &&
                hops[2].textContent.includes('Contains dataset'), trace.textContent);
            var datasetLinks = hops[1].querySelectorAll('button');
            datasetLinks[0].click();
            record('decoded command opens with exact column highlight', d.querySelector('#impact-evidence mark').textContent === 'Amount' &&
                d.querySelector('#impact-evidence pre').textContent === 'SELECT Amount FROM dbo.vFees WHERE Amount > 1');
            get('impact-return').click();
            datasetLinks[datasetLinks.length - 1].click();
            record('XML opens separately at its command container', d.querySelector('#impact-evidence mark').textContent === commandXml &&
                d.querySelector('#impact-evidence pre').textContent === reportText);
            get('impact-return').click();
            record('return keeps the expanded path and restores focus', trace.open && d.activeElement === datasetLinks[datasetLinks.length - 1]);
            get('impact-sources').querySelector('button').click();
            record('removing the view invalidates every path immediately', !findings.children.length);
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('the missing producer cannot leave a report path', !findings.querySelector('.impact-downstream') &&
                findings.querySelectorAll('.impact-loss').length === 1 && get('impact-status').textContent.includes('3 unknowns'));
            get('impact-clear').click();
            pasteConsumer('SELECT s.Fee, s.Tuition FROM dbo.Student s; EXEC(@sql);');
            var originalConsumer = consumer.value;
            get('impact-rename').click();
            var proposed = get('impact-name'), confirmRename = get('impact-confirm');
            function typeName(name) {
                proposed.value = name;
                proposed.dispatchEvent(new Event('input'));
            }
            typeName('dbo.Tuition');
            record('rename requires one valid component and focuses the name', d.activeElement === proposed && check.disabled && confirmRename.disabled);
            typeName('Id');
            confirmRename.click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('a collision produces no changes', !findings.children.length && get('impact-status').textContent.includes('in use'));
            typeName('Tuition');
            record('editing a proposal resets confirmation', !confirmRename.checked && check.disabled);
            confirmRename.click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('before and after bindings distinguish new references, losses and unknowns', findings.textContent.includes('dbo.Student.Fee → dbo.Student.Tuition') && findings.textContent.includes('Lost') &&
                findings.textContent.includes('Newly bound') && findings.textContent.includes('Untested references'), findings.textContent);
            findings.querySelector('button').click();
            record('rename evidence links to the original declaration', d.querySelector('#impact-evidence mark').textContent === 'Fee' && d.querySelector('#impact-evidence pre').textContent === baseline);
            get('impact-return').click();
            findings.querySelector('.impact-loss button').click();
            record('occurrence evidence preserves the original table alias', d.querySelector('#impact-evidence mark').textContent === 'Fee' && d.querySelector('#impact-evidence pre').textContent === originalConsumer);
            get('impact-return').click();
            subject.value = 'table';
            subject.dispatchEvent(new Event('change'));
            record('changing target clears confirmed names and stale results', !findings.children.length && !proposed.value && !confirmRename.checked && get('impact-rename').textContent === 'Rename table');
            typeName('Learner');
            confirmRename.click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('table proposal preserves inputs and links old name', findings.textContent.includes('dbo.Student → dbo.Learner') &&
                consumer.value === originalConsumer && editor.value === baseline);
            get('impact-discard').click();
            record('cancel rename restores usage mode without edits', get('impact-uses').getAttribute('aria-pressed') === 'true' &&
                get('impact-proposal').hidden && !findings.children.length && consumer.value === originalConsumer && editor.value === baseline);
            subject.value = 'column';
            subject.dispatchEvent(new Event('change'));
            var profile = get('impact-dialect');
            pasteConsumer('SELECT Fee FROM dbo.Student');
            for (const dialectName of ['postgres', 'db2', 'sqlite', 'tsql']) {
                profile.value = dialectName;
                profile.dispatchEvent(new Event('change'));
                get('impact-rename').click();
                typeName('Tuition');
                confirmRename.click();
                check.click();
                await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
                record(dialectName + ' rename is available with an explicit profile', !!findings.querySelector('.impact-loss') && get('impact-status').textContent.includes('1 lost'));
            }
            get('impact-discard').click();
            get('impact-clear').click();
            var hub = ['CREATE VIEW dbo.Hub AS SELECT Fee FROM dbo.Student;'];
            for (var n = 0; n < 200; n++)
                hub.push('CREATE VIEW dbo.Branch' + n + ' AS SELECT Fee FROM dbo.Hub;');
            pasteConsumer(hub.join('\n'));
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            var pager = get('impact-page'), search = get('impact-search');
            record('list pages a 200-reader hub without losing totals', findings.querySelectorAll('article').length === 12 &&
                pager.textContent.includes('of 201') && get('impact-status').textContent.includes('200 downstream'));
            get('impact-graph').click();
            findings.querySelector('.impact-tree li button').click();
            record('graph expands one hop, shows overflow and stays below the node and edge budgets', pager.textContent.includes('188 more') && findings.querySelectorAll('.impact-node').length <= 60 &&
                findings.querySelectorAll('.impact-edge').length <= 120 && findings.querySelectorAll('li').length === 12);
            pager.querySelectorAll('button')[1].click();
            record('paging keeps the selected producer', pager.textContent.includes('13–24') &&
                findings.querySelector('[aria-current]').textContent.includes('dbo.Hub'));
            get('impact-list').click();
            search.value = 'Branch199';
            search.dispatchEvent(new Event('input'));
            record('search spans all pages while counts stay complete', findings.querySelectorAll('article').length === 1 && findings.textContent.includes('Branch199') &&
                get('impact-status').textContent.includes('200 downstream') && !!get('impact-json').onclick);
            findings.querySelector('.impact-jump').click();
            record('a filtered reader can be pinned past the first graph page', findings.querySelector('[aria-current]').textContent.includes('Branch199') && findings.textContent.includes('dbo.Hub'));
            pasteConsumer(projection);
            record('edits remove the graph and disconnect both downloads', get('impact-tools').hidden && !get('impact-json').onclick && !get('impact-markdown').onclick && !findings.children.length);
            pasteConsumer('CREATE PROC dbo.A AS BEGIN UPDATE dbo.Student SET Fee=1; EXEC dbo.B; END;\nGO\n' +
                'CREATE PROC dbo.B AS BEGIN EXEC dbo.A; END;');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            get('impact-graph').click();
            for (var hop = 0; hop < 2; hop++)
                findings.querySelector('li button').click();
            record('cycle links return to a previous step', findings.textContent.includes('Return to step 1'));
            findings.querySelector('li button').click();
            record('following a cycle shortens the pinned path', findings.querySelector('[aria-current]').textContent.includes('dbo.A'));
            var chain = ['CREATE VIEW dbo.Step0 AS SELECT Fee FROM dbo.Student;'];
            for (var level = 1; level <= 25; level++)
                chain.push('CREATE VIEW dbo.Step' + level + ' AS SELECT Fee FROM dbo.Step' + (level - 1) + ';');
            pasteConsumer(chain.join('\n'));
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            search.value = 'Step25';
            search.dispatchEvent(new Event('input'));
            findings.querySelector('.impact-jump').click();
            record('deep paths pin the selected step and page earlier ancestors', findings.querySelector('[aria-current]').textContent.includes('Step25') &&
                findings.querySelectorAll('.impact-node').length === 13 && findings.textContent.includes('14 earlier'));
            findings.querySelector('.impact-tree > button:nth-of-type(2)').click();
            record('moving back one trail page keeps direction and focus', findings.querySelector('[aria-current]').textContent.includes('Step13') &&
                d.activeElement === findings.querySelector('[aria-current]'));
            get('impact-clear').click();
            get('impact-back').click();
            get('btn-erd-query').click();
            record('impact leaves builder picks and SQL intact', sql() === beforeImpact && sql().includes('Fee'), sql());
            get('btn-qb-close').click();
            compareButton.click();
            reviseDraft(baseline.replace('Fee', 'Tuition'));
            for (const side of ['left', 'right'])
                if (!get('compare-' + side).checked)
                    get('compare-' + side).click();
            await compareDraft();
            renames.open = true;
            decision('choose').click();
            await decide('confirm');
            filterResults.value = 'Tuition';
            filterResults.dispatchEvent(new Event('input'));
            var selectedChange = compareRows.querySelector('button');
            selectedChange.click();
            get('compare-impact').click();
            pasteConsumer('SELECT Amount FROM dbo.vFees; SELECT Fee FROM archive.Student; EXEC(@sql);');
            sqlFiles = new body.DataTransfer();
            reports = new body.DataTransfer();
            sqlFiles.items.add(new body.File(['CREATE VIEW dbo.vFees AS SELECT Fee AS Amount FROM dbo.Student;'], 'fees.sql'));
            sqlFiles.items.add(new body.File(['CREATE PROC dbo.SetFee AS BEGIN UPDATE dbo.Student SET Fee=1; END;'], 'update.sql'));
            reports.items.add(new body.File([reportText], 'fees.rdl'));
            get('impact-files').files = sqlFiles.files;
            get('impact-files').dispatchEvent(new Event('change'));
            get('impact-reports').files = reports.files;
            get('impact-reports').dispatchEvent(new Event('change'));
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            d.querySelector('#impact-sources input').click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('comparison checks the same school report and dynamic gap', findings.querySelectorAll('.impact-downstream').length === 3 &&
                get('impact-status').textContent.includes('3 downstream · 1 unknown') && findings.textContent.includes('Fees report'), get('impact-status').textContent);
            get('impact-back').click();
            record('selected scope attaches to the current full review', get('compare-attached').textContent.includes('2 direct · 3 downstream') &&
                d.activeElement === selectedChange && filterResults.value === 'Tuition' && editor.value === baseline, get('compare-attached').textContent);
            var oldExport = get('compare-json').onclick;
            await decide('undo');
            record('decision changes invalidate attached evidence and old exports', !get('compare-attached').textContent &&
                oldExport !== get('compare-json').onclick);
            filterResults.value = '';
            filterResults.dispatchEvent(new Event('input'));
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            get('impact-clear').click();
            get('impact-back').click();
            reviseDraft(baseline.replace('Fee INT', 'Fee INT,' + Array.from({ length: 43 }, (_, i) => 'Extra' + i + ' INT').join(',')));
            if (!get('compare-right').checked)
                get('compare-right').click();
            await compareDraft();
            var pages = get('compare-pages');
            filterResults.value = 'Extra';
            filterResults.dispatchEvent(new Event('input'));
            record('wide comparisons bound the first page', !pages.hidden && compareRows.querySelectorAll('button').length === 40, pages.textContent);
            pages.querySelectorAll('button')[1].click();
            record('next page retains all remaining additions', compareRows.querySelectorAll('button').length === 3, pages.textContent);
            compareRows.querySelector('button').click();
            record('added columns cannot start an impact check', get('compare-impact').disabled && !!get('compare-impact-note').textContent);
            get('compare-return').click();
            get('compare-close').click();
            get('btn-erd-query').click();
            record('the comparison round trip preserves the original query', sql() === beforeImpact, sql());
            get('btn-qb-close').click();
            if (get('erd-inspector').hidden)
                d.querySelector('.erd-card[data-entity-id="DBO.STUDENT"]').click();
            get('btn-impact').click();
            pasteConsumer(projection);
            check.click();
            editor.value += ' '.repeat(100001);
            editor.dispatchEvent(new Event('input'));
            record('paused DDL edits invalidate open impact results immediately', !impactDialog.open && !get('impact-results').children.length);
            record('paused DDL cannot open a stale Before snapshot', compareButton.disabled);
            get('btn-erd-draw').click();
            compareButton.click();
            reviseDraft(baseline);
            await compareDraft();
            editor.value = baseline.replace('Fee', 'Tuition');
            editor.dispatchEvent(new Event('input'));
            record('Before revisions close an active comparison', !comparison.open && !compareRows.children.length);
            await until(function () { return !compareButton.disabled; }, POLL_TIMEOUT_MS);
            compareButton.click();
            record('new Before retains only unpaired draft text', draft.value === baseline &&
                get('compare-before').value === editor.value && !get('compare-scope').checked &&
                !get('compare-left').checked && compareStatus.textContent.includes('Before changed'));
            get('compare-discard').click();
            get('compare-close').click();
            const emailDDL = 'CREATE TABLE dbo.Student (StudentId INT NOT NULL PRIMARY KEY, Email VARCHAR(100) NULL);';
            editor.value = emailDDL;
            get('btn-erd-draw').click();
            compareButton.click();
            reviseDraft(emailDDL.replace('100', '50'));
            await compareDraft();
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            get('impact-clear').click();
            record('verified reduction enables a declaration-only check', impactDialog.open && !check.disabled &&
                get('impact-dialect').disabled && get('impact-status').textContent.includes('declaration alone'));
            const limits = d.querySelectorAll('.impact-change button');
            for (const [i, token] of ['100', '50'].entries()) {
                limits[i].click();
                record('length evidence opens the correct snapshot ' + token, d.querySelector('#impact-evidence mark').textContent === token &&
                    d.querySelector('#impact-evidence pre').textContent === (i ? draft.value : emailDDL));
                get('impact-return').click();
            }
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('empty investigation keeps coverage unknown and export available', get('impact-status').textContent.includes('coverage is unknown') && !get('impact-tools').hidden);
            get('impact-back').click();
            record('declaration-only assessment returns its actual scope', get('compare-attached').textContent.includes('unsupplied'));
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            pasteConsumer('SELECT StudentId FROM dbo.Student;');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('checked unrelated SQL differs from missing SQL', get('impact-status').textContent.includes('No established consumers') &&
                !findings.querySelector('article') && get('impact-selected').textContent.includes('51–100 bytes'));
            pasteConsumer('INSERT INTO dbo.Student (StudentId, Email) VALUES (@Id, @Email);' +
                'UPDATE dbo.Student SET Email=@NewEmail WHERE StudentId=@Id;' +
                'SELECT s.StudentId FROM dbo.Student s WHERE s.Email=@Search;SELECT StudentId FROM dbo.Student;');
            sqlFiles = new body.DataTransfer();
            reports = new body.DataTransfer();
            sqlFiles.items.add(new body.File(['CREATE VIEW dbo.vContact AS SELECT s.StudentId, s.Email AS Address FROM dbo.Student s;'], 'view.sql'));
            const contact = reportText.replace(commandXml, '<CommandText>SELECT v.Address FROM dbo.vContact v;</CommandText>')
                .replace('Name="Fees"', 'Name="Contact"');
            reports.items.add(new body.File([contact], 'Contact.rdl'));
            get('impact-files').files = sqlFiles.files;
            get('impact-files').dispatchEvent(new Event('change'));
            get('impact-reports').files = reports.files;
            get('impact-reports').dispatchEvent(new Event('change'));
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            d.querySelector('#impact-sources input').click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('length review separates writers, comparison, projection, dataset and report', findings.querySelectorAll('article').length === 6 && findings.querySelectorAll('.impact-warning').length === 2 &&
                findings.textContent.includes('Comparison ·') && findings.textContent.includes('Mapped output') &&
                findings.textContent.includes('Uses a mapped output') && findings.textContent.includes('Contains a dependent dataset') &&
                get('impact-status').textContent.includes('2 downstream · 0 unknown'), findings.textContent);
            get('impact-clear').click();
            record('clearing inputs removes stale length results but keeps the warning', get('impact-tools').hidden &&
                !findings.children.length && get('impact-selected').textContent.includes('51–100 bytes'));
            get('impact-back').click();
            record('invalidated narrowing does not attach to comparison', !get('compare-attached').textContent);
            reviseDraft(emailDDL.replace('100) NULL', '50) NOT NULL'));
            await compareDraft();
            compareRows.querySelector('button').click();
            record('mixed length and nullability edits stay out of scope', get('compare-impact').disabled &&
                get('compare-impact-note').textContent.includes('other edits'));
            get('compare-return').click();
            // Reuse the same declarations to catch stale unit labels and exports
            // as the user switches the comparison profile.
            for (const dialect of ['postgres', 'db2', 'sqlite', 'tsql']) {
                const profile = get('compare-profile');
                profile.value = dialect;
                profile.dispatchEvent(new Event('change'));
                record(dialect + ' invalidates the earlier assessment and evidence', !get('compare-attached').textContent && !compareRows.children.length && !get('compare-scope').checked);
                reviseDraft(emailDDL.replace('100', '50'));
                await compareDraft();
                compareRows.querySelector('button').click();
                const note = get('compare-impact-note').textContent;
                if (dialect === 'db2' || dialect === 'sqlite') {
                    record(dialect + ' keeps the textual diff and explains why width impact is unavailable', get('compare-impact').disabled && note.includes(dialect === 'db2' ? 'string units' : 'does not enforce') &&
                        get('compare-new').textContent.includes('50'));
                    get('compare-return').click();
                    continue;
                }
                const unit = dialect === 'postgres' ? 'characters' : 'bytes';
                get('compare-impact').click();
                get('impact-clear').click();
                const panel = get('impact-selected');
                record(dialect + ' has matching profile, evidence units and declaration warning', get('impact-dialect').value === dialect && note.includes(unit) && panel.textContent.includes('51–100 ' + unit) &&
                    panel.querySelector('button').textContent.includes('100 ' + unit) &&
                    !panel.textContent.includes(dialect === 'postgres' ? 'bytes' : 'characters'));
                pasteConsumer("UPDATE dbo.Student SET Email='abc' WHERE StudentId=7;");
                check.click();
                await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
                record(dialect + ' binds one writer after a profile change', findings.querySelectorAll('article').length === 1 &&
                    findings.textContent.includes('Write target') && get('impact-json').onclick !== null, findings.textContent);
                get('impact-back').click();
                record(dialect + ' attaches only the current unit', get('compare-attached').textContent.includes('50 ' + unit));
            }
            const requiredDDL = emailDDL.replace('100) NULL', '100) NOT NULL');
            reviseDraft(requiredDDL);
            await compareDraft();
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            const nullNote = get('impact-selected');
            record('required column check locks the declaration and shows data uncertainty', impactDialog.open && !check.disabled &&
                nullNote.textContent.includes('NULL → NOT NULL') && nullNote.textContent.includes('not inspected') &&
                get('impact-modes').hidden && get('impact-dialect').disabled);
            nullNote.querySelectorAll('button')[1].click();
            record('nullability evidence opens the original After clause', d.querySelector('#impact-evidence mark').textContent === 'NOT NULL' &&
                d.querySelector('#impact-evidence pre').textContent === requiredDDL);
            get('impact-return').click();
            pasteConsumer('INSERT INTO dbo.Student (StudentId) VALUES(1);UPDATE dbo.Student SET Email=NULL;' +
                'INSERT INTO dbo.Student (Email, StudentId) VALUES(@incoming,2);');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('tightening distinguishes omission, explicit NULL and unknown parameters', findings.querySelectorAll('article').length === 3 &&
                findings.textContent.includes('No default is declared') && findings.textContent.includes('Explicit NULL conflicts') &&
                findings.textContent.includes('value is unknown'), findings.textContent);
            const nullButton = Array.from(d.querySelectorAll('#impact-results button')).find(b => b.textContent.startsWith('Explicit NULL'));
            nullButton.click();
            record('write evidence selects the value separately from the column name', d.querySelector('#impact-evidence mark').textContent === 'NULL');
            get('impact-return').click();
            get('impact-back').click();
            record('comparison retains the completed nullability assessment', get('compare-attached').textContent.includes('NULL → NOT NULL') &&
                get('compare-attached').textContent.includes('3 direct'));
            get('compare-close').click();
            editor.value = requiredDDL;
            get('btn-erd-draw').click();
            compareButton.click();
            reviseDraft(emailDDL);
            await compareDraft();
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            pasteConsumer('SELECT COUNT(*) FROM dbo.Student;SELECT COUNT(s.Email) FROM dbo.Student s;' +
                'SELECT s.StudentId FROM dbo.Student s LEFT JOIN dbo.Student c ON s.StudentId=c.StudentId WHERE c.Email IS NULL;');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('relaxation separates null-sensitive COUNT from COUNT(*) and outer join NULLs', nullNote.textContent.includes('NOT NULL → NULL') && findings.querySelectorAll('article').length === 2 &&
                findings.textContent.includes('COUNT(column) ignores') && findings.textContent.includes('outer join can supply NULL'), findings.textContent);
            get('impact-clear').click();
            check.click();
            get('impact-cancel').click();
            get('impact-back').click();
            record('cancelled nullability review leaves no attached result', !get('compare-attached').textContent);
            get('compare-close').click();
            const invoice = (type) => 'CREATE TABLE dbo.Invoice (Id INT, Amount ' + type + ' NULL);';
            async function numericDraft(beforeType, afterType) {
                editor.value = invoice(beforeType);
                get('btn-erd-draw').click();
                compareButton.click();
                reviseDraft(invoice(afterType));
                await compareDraft();
                compareRows.querySelector('button').click();
            }
            await numericDraft('DECIMAL(10,2)', 'DECIMAL (10, 4)');
            get('compare-impact').click();
            const capacity = get('impact-selected');
            record('decimal trade-off displays both capacities before consumer files are attached', capacity.textContent.includes('Whole digits · 8 → 6') && capacity.textContent.includes('Fractional digits · 2 → 4') &&
                capacity.textContent.includes('overflow') && !check.disabled);
            capacity.querySelectorAll('button')[1].click();
            record('numeric evidence covers the complete written type', d.querySelector('#impact-evidence mark').textContent === 'DECIMAL (10, 4)');
            get('impact-return').click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('numeric warning remains independent of unsupplied consumers', get('impact-status').textContent.includes('coverage is unknown') &&
                !findings.querySelector('article') && !get('impact-tools').hidden);
            pasteConsumer('INSERT INTO dbo.Invoice (Id, Amount) VALUES (1,@price);SELECT Id FROM dbo.Invoice;');
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('only the exact numeric writer is found', findings.querySelectorAll('article').length === 1 &&
                findings.textContent.includes('possible overflow') && !findings.textContent.includes('truncation'));
            get('impact-back').click();
            record('numeric summary attaches to this declaration pair', get('compare-attached').textContent.includes('DECIMAL(10,2) → DECIMAL(10,4)'));
            reviseDraft(invoice('DECIMAL(9,1)'));
            record('editing the numeric target clears the previous assessment', !get('compare-attached').textContent);
            await compareDraft();
            compareRows.querySelector('button').click();
            get('compare-impact').click();
            record('fraction loss with stable whole digits warns about rounding', capacity.textContent.includes('Whole digits · 8 → 8') &&
                capacity.textContent.includes('Fractional digits · 2 → 1') && capacity.textContent.includes('Rounding'));
            get('impact-clear').click();
            get('impact-back').click();
            get('compare-close').click();
            await numericDraft('BIGINT', 'SMALLINT');
            get('compare-impact').click();
            record('integer range limits are exact and visible', capacity.textContent.includes('-9223372036854775808 to 9223372036854775807') &&
                capacity.textContent.includes('-32768 to 32767'));
            get('impact-back').click();
            get('compare-close').click();
            await numericDraft('INT', 'DECIMAL(12,2)');
            record('unqualified cross-family conversions cannot start an investigation', get('compare-impact').disabled &&
                get('compare-impact-note').textContent.includes('independent review'));
            get('compare-return').click();
            get('compare-close').click();
            const guarantee = 'CONSTRAINT UQ_Pid UNIQUE (Pid)';
            const guaranteeDDL = 'CREATE TABLE dbo.Parent (Id INT NOT NULL PRIMARY KEY);' +
                'CREATE TABLE dbo.Child (Pid INT NOT NULL, FOREIGN KEY(Pid) REFERENCES dbo.Parent(Id), ' + guarantee + ');';
            const childJoin = 'SELECT p.Id FROM dbo.Parent p LEFT JOIN dbo.Child c ON c.Pid=p.Id;';
            async function compareGuarantees(extra) {
                editor.value = guaranteeDDL + extra;
                get('btn-erd-draw').click();
                compareButton.click();
                reviseDraft(editor.value.replace(', ' + guarantee, ''));
                get('compare-right-keys').click();
                await compareDraft();
                compareRows.querySelector('button').click();
                record('both key lists are required before investigation', get('compare-impact').disabled &&
                    get('compare-impact-note').textContent.includes('both key'));
                get('compare-return').click();
                get('compare-left-keys').click();
                await compareDraft();
                compareRows.querySelector('button').click();
                get('compare-impact').click();
            }
            await compareGuarantees('');
            record('lost uniqueness is visible before checking consumers', capacity.textContent.includes('Uniqueness evidence lost') &&
                capacity.textContent.includes('No rows were inspected') && !check.disabled && get('impact-modes').hidden);
            capacity.querySelector('button').click();
            record('key evidence points to the original declaration', d.querySelector('#impact-evidence mark').textContent === guarantee);
            get('impact-return').click();
            pasteConsumer(childJoin);
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('match bounds and required matches identify opposite endpoints', findings.textContent.includes('At most one match in dbo.Child · lost') &&
                findings.textContent.includes('Required match in dbo.Parent via foreign key · preserved'), findings.textContent);
            const proofButton = Array.from(d.querySelectorAll('#impact-results button')).find(b => b.textContent.includes('ON equality'));
            proofButton.click();
            record('key proof links to the written ON clause', d.querySelector('#impact-evidence mark').textContent === 'ON c.Pid=p.Id');
            get('impact-return').click();
            get('impact-back').click();
            record('key summary returns to comparison', get('compare-attached').textContent.includes('Key evidence lost'));
            reviseDraft(guaranteeDDL);
            record('new revision clears key evidence', !get('compare-attached').textContent && editor.value === guaranteeDDL);
            get('compare-close').click();
            const backup = 'CREATE UNIQUE INDEX IX_Pid ON dbo.Child (Pid);';
            await compareGuarantees(backup);
            record('alternative uniqueness is kept separately from the removed declaration', capacity.textContent.includes('Uniqueness evidence preserved') && capacity.textContent.includes('IX_Pid'));
            capacity.querySelectorAll('button')[1].click();
            record('support navigates to the surviving After index', d.querySelector('#impact-evidence mark').textContent.startsWith('CREATE UNIQUE INDEX'));
            get('impact-return').click();
            get('impact-clear').click();
            get('impact-back').click();
            get('compare-close').click();
            editor.value = 'CREATE TABLE dbo.Parent (Id INT PRIMARY KEY);' +
                'CREATE TABLE dbo.Child (Pid INT, CONSTRAINT FK_Parent FOREIGN KEY(Pid) REFERENCES dbo.Parent(Id));';
            get('btn-erd-draw').click();
            d.querySelector('.erd-card[data-entity-id="DBO.PARENT"]').click();
            get('btn-impact').click();
            get('impact-clear').click();
            check.click();
            await until(function () { return !check.disabled; }, POLL_TIMEOUT_MS);
            record('a DDL-only review exposes the referenced FK', get('impact-status').textContent.includes('1 foreign key') && get('impact-results').textContent.includes('Referenced FK'));
            get('impact-results').querySelector('button').click();
            record('FK evidence opens its DDL and preserves the declaration', d.querySelector('#impact-evidence mark').textContent.includes('FK_Parent') &&
                d.querySelector('#impact-evidence pre').textContent === editor.value);
            get('impact-back').click();
            var longEntityName = 'dbo.BillingAdjustmentAwaitingFinanceApproval';
            get('erd-sql').value = 'CREATE TABLE ' + longEntityName + ' (Id INT PRIMARY KEY);';
            get('btn-erd-draw').click();
            var longTitle = d.querySelector('#erd-cards .erd-card h3');
            var longCard = longTitle && longTitle.closest('.erd-card');
            var longTitleStyle = longTitle ? body.getComputedStyle(longTitle) : null;
            record('long ERD identifiers wrap completely inside their cards', !!longTitle && !!longCard && longTitle.textContent === longEntityName &&
                !!longTitleStyle && longTitleStyle.overflowWrap === 'anywhere' &&
                longTitle.clientWidth > 0 && longTitle.scrollWidth <= longTitle.clientWidth &&
                longTitle.getBoundingClientRect().right <= longCard.getBoundingClientRect().right);
            const schoolDDL = 'CREATE TABLE dbo.Student (StudentId INT NOT NULL PRIMARY KEY, Fee INT NOT NULL);\n' +
                'CREATE TABLE dbo.Guardian (GuardianId INT NOT NULL PRIMARY KEY, StudentId INT NOT NULL, ActiveFlag INT NOT NULL, ' +
                'FOREIGN KEY (StudentId) REFERENCES dbo.Student(StudentId));\n' +
                'CREATE TABLE dbo.Payment (PaymentId INT NOT NULL PRIMARY KEY, StudentId INT NOT NULL, Amount INT NOT NULL, ' +
                'FOREIGN KEY (StudentId) REFERENCES dbo.Student(StudentId));';
            const pastedSQL = 'SELECT s.StudentId, s.Fee, g.GuardianId FROM dbo.Student s INNER JOIN dbo.Guardian g ' +
                'ON g.StudentId = s.StudentId;';
            editor.value = schoolDDL;
            get('btn-erd-draw').click();
            if (get('btn-erd-query').getAttribute('aria-pressed') !== 'true')
                get('btn-erd-query').click();
            get('btn-qb-clear').click();
            const launch = get('btn-review-sql'), dialogSQL = get('join-dialog'), draftSQL = get('join-sql');
            const resultSQL = get('join-result'), checkSQL = get('join-check'), intentSQL = get('join-expectation');
            function pasteJoin(value) {
                draftSQL.value = value;
                draftSQL.dispatchEvent(new Event('input'));
            }
            function escapeJoin() {
                dialogSQL.dispatchEvent(new body.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
            }
            launch.focus();
            launch.click();
            record('pasted join launches without picks or automatic intent', dialogSQL.open && checkSQL.disabled &&
                d.activeElement === draftSQL && !intentSQL.value);
            pasteJoin(pastedSQL);
            checkSQL.click();
            record('pasted join binds key with no findings until requested', get('join-key').textContent === 'dbo.Student.StudentId' &&
                !get('join-choice').hidden && !resultSQL.querySelector('.qb-finding') && !!dialogSQL.querySelector('.sql-keyword'));
            intentSQL.value = 'exactly';
            intentSQL.dispatchEvent(new Event('change'));
            record('pasted INNER shows two risks without builder examples', resultSQL.querySelectorAll('.risk').length === 2 &&
                !resultSQL.querySelector('[data-action="example"]'), resultSQL.textContent);
            const pastedExample = resultSQL.querySelector('[data-action="pasted-example"]');
            pastedExample.click();
            record('pasted example traces a missing and repeated key', example.open && example.textContent.includes('Same row count') &&
                example.textContent.includes('pasted query') && example.querySelectorAll('.example-evidence button').length === 2);
            example.querySelector('.example-evidence button').click();
            record('example returns to exact written predicate', !example.open &&
                get('join-evidence').querySelector('mark').textContent === 'ON g.StudentId = s.StudentId');
            escapeJoin();
            record('Escape returns to the pasted example action', d.activeElement === pastedExample);
            pastedExample.click();
            pasteJoin(pastedSQL.replace(';', ' WHERE g.ActiveFlag = 1;'));
            pastedExample.click();
            checkSQL.click();
            record('a filter expires open and detached examples without dropping the filter', !example.open &&
                !resultSQL.querySelector('[data-action="pasted-example"]') && resultSQL.textContent.includes('WHERE'));
            pasteJoin(pastedSQL);
            checkSQL.click();
            const dialectSQL = get('join-profile');
            for (const profile of ['postgres', 'db2', 'sqlite', 'tsql']) {
                dialectSQL.value = profile;
                dialectSQL.dispatchEvent(new Event('change'));
                record('changing profile clears the result and intent ' + profile, !resultSQL.textContent && !intentSQL.value);
                checkSQL.click();
                record('profile checks the written DDL ' + profile, profile === 'sqlite' ? get('join-choice').hidden :
                    !get('join-choice').hidden && !!get('join-key').textContent, resultSQL.textContent);
            }
            intentSQL.value = 'exactly';
            intentSQL.dispatchEvent(new Event('change'));
            const onLink = resultSQL.querySelector('[data-evidence="2"]');
            onLink.click();
            record('pasted SQL evidence selects the written equality', get('join-evidence').querySelector('mark').textContent ===
                'ON g.StudentId = s.StudentId' && get('join-location').textContent.includes('SQL'));
            escapeJoin();
            record('escape from pasted evidence restores the selected trigger', d.activeElement === onLink && dialogSQL.open);
            resultSQL.querySelector('[data-evidence="4"]').click();
            record('DDL evidence selects the declared FK', get('join-location').textContent.includes('DDL') &&
                get('join-evidence').querySelector('mark').textContent === 'FOREIGN KEY (StudentId) REFERENCES dbo.Student(StudentId)');
            pasteJoin(pastedSQL.replace('INNER', 'LEFT'));
            onLink.click();
            record('pasted edits clear results and expire old SQL and DDL links', get('join-evidence').hidden && !resultSQL.textContent);
            checkSQL.click();
            record('pasted LEFT keeps the same intent and clears only inclusion risk', intentSQL.value === 'exactly' && resultSQL.querySelectorAll('.risk').length === 1 &&
                !!resultSQL.querySelector('[data-rule="repetition"].risk'));
            const leftSQL = draftSQL.value;
            pasteJoin(leftSQL.replace(';', ' AND g.ActiveFlag = 1;'));
            checkSQL.click();
            record('ON tests children before padding', get('join-status').textContent.includes('ON filter on dbo.Guardian') &&
                resultSQL.textContent.includes('All base rows included') && !!resultSQL.querySelector('[data-rule="repetition"].risk'));
            const filterLink = resultSQL.querySelector('[data-evidence="6"]');
            filterLink.click();
            record('SQL filter evidence selects the added conjunct', get('join-evidence').querySelector('mark').textContent === 'AND g.ActiveFlag = 1');
            escapeJoin();
            record('Escape restores filter link focus', d.activeElement === filterLink);
            resultSQL.querySelector('[data-evidence="7"]').click();
            record('Filter column evidence selects its declaration', get('join-evidence').querySelector('mark').textContent === 'ActiveFlag INT NOT NULL');
            const whereSQL = leftSQL.replace(';', ' WHERE g.ActiveFlag = 1;');
            pasteJoin(whereSQL);
            filterLink.click();
            record('moving a filter clears old evidence and placement', get('join-evidence').hidden && !resultSQL.textContent &&
                !get('join-status').textContent.includes('ON filter'));
            checkSQL.click();
            record('WHERE removes preservation without rewriting the SQL', resultSQL.querySelectorAll('.risk').length === 2 &&
                get('join-status').textContent.includes('WHERE filter') && resultSQL.textContent.includes('replacement') &&
                draftSQL.value === whereSQL && intentSQL.value === 'exactly');
            resultSQL.querySelector('[data-evidence="6"]').click();
            record('WHERE evidence follows the moved predicate', get('join-evidence').querySelector('mark').textContent === 'WHERE g.ActiveFlag = 1');
            pasteJoin(leftSQL.replace(';', ' WHERE g.GuardianId IS NULL;'));
            checkSQL.click();
            record('only unmatched parents remain', resultSQL.textContent.includes('only unmatched') &&
                resultSQL.querySelectorAll('.risk').length === 1 && !!resultSQL.querySelector('[data-rule="inclusion"].risk'));
            pasteJoin(leftSQL.replace(';', ' WHERE g.GuardianId = 7;'));
            checkSQL.click();
            record('fixed child key caps repetition', resultSQL.textContent.includes('At most one match') &&
                !!resultSQL.querySelector('[data-rule="inclusion"].risk'));
            const groupedSQL = leftSQL.replace('s.Fee, g.GuardianId', 'COUNT(*) AS JoinedRows, COUNT(g.GuardianId) AS Guardians')
                .replace(';', ' GROUP BY s.StudentId;');
            pasteJoin(groupedSQL);
            checkSQL.click();
            record('grouped LEFT explains count arguments without a duplicate warning', !resultSQL.querySelector('.risk') &&
                resultSQL.querySelectorAll('[data-rule="count"]').length === 2 && resultSQL.textContent.includes('JoinedRows') &&
                resultSQL.textContent.includes('Guardians') && resultSQL.textContent.includes('contributes 0') &&
                !resultSQL.querySelector('[data-action="example"]') && draftSQL.value === groupedSQL);
            for (const [index, source] of [[6, 'GROUP BY s.StudentId'], [7, 'COUNT(*)'], [8, 'COUNT(g.GuardianId)'],
                [9, 'GuardianId INT NOT NULL PRIMARY KEY']]) {
                const link = resultSQL.querySelector('[data-evidence="' + index + '"]');
                link.click();
                record('group evidence selects ' + source, get('join-evidence').querySelector('mark').textContent === source);
                escapeJoin();
                record('group evidence restores focus ' + source, d.activeElement === link);
            }
            const expiredCount = resultSQL.querySelector('[data-evidence="8"]');
            pasteJoin(groupedSQL.replace('LEFT', 'INNER').replace('g.GuardianId', 'g.ActiveFlag'));
            expiredCount.click();
            record('count edits expire old evidence', get('join-evidence').hidden && !resultSQL.textContent);
            checkSQL.click();
            record('INNER has a missing group and a refreshed count argument', !!resultSQL.querySelector('[data-rule="inclusion"].risk') &&
                resultSQL.textContent.includes('no group and no count') && resultSQL.textContent.includes('COUNT(g.ActiveFlag)') &&
                !resultSQL.textContent.includes('contributes 0'));
            pasteJoin(groupedSQL.replace('JoinedRows', '[<img src=x>]'));
            checkSQL.click();
            record('count labels are inert text', !dialogSQL.querySelector('img') && resultSQL.textContent.includes('<img src=x>'));
            const sumSQL = leftSQL.replace('s.Fee, g.GuardianId', 'SUM(p.Amount) AS Paid')
                .replace(';', ' LEFT JOIN dbo.Payment p ON p.StudentId=s.StudentId GROUP BY s.StudentId;');
            pasteJoin(sumSQL);
            checkSQL.click();
            const once = get('join-once');
            record('SUM offers a separate source key expectation', !once.checked && !get('join-contributor').hidden &&
                get('join-source-key').textContent === 'dbo.Payment.PaymentId' && !resultSQL.querySelector('.risk') &&
                resultSQL.textContent.includes('2 contributions') && resultSQL.textContent.includes('SUM returns NULL'));
            once.click();
            record('contribution warning is independent of group cardinality', !!resultSQL.querySelector('[data-rule="contribution"].risk') &&
                !resultSQL.querySelector('[data-rule="repetition"].risk') && draftSQL.value === sumSQL);
            for (const [label, source] of [['First Join', 'LEFT JOIN dbo.Guardian g'], ['Second Join', 'LEFT JOIN dbo.Payment p'],
                ['Group key', 'GROUP BY s.StudentId'], ['SUM(p.Amount)', 'SUM(p.Amount)'], ['Amount', 'Amount INT NOT NULL'],
                ['Contribution key', 'PRIMARY KEY']]) {
                const link = Array.from(resultSQL.querySelectorAll('button'))
                    .find(button => { var _a; return (_a = button.textContent) === null || _a === void 0 ? void 0 : _a.endsWith(' · ' + label); });
                if (!link) {
                    record('Missing evidence button ' + label, false);
                    continue;
                }
                link.click();
                record('Contribution evidence selects ' + source, get('join-evidence').querySelector('mark').textContent === source);
                escapeJoin();
                record('Contribution evidence restores focus ' + source, d.activeElement === link);
            }
            pasteJoin(sumSQL.replace('p.Amount', 's.Fee'));
            checkSQL.click();
            record('Switching amount resets source intent and traces both branches', !once.checked &&
                get('join-source-key').textContent === 'dbo.Student.StudentId' && resultSQL.textContent.includes('6 contributions'));
            pasteJoin(sumSQL.replace('p.Amount', 'DISTINCT p.Amount'));
            checkSQL.click();
            record('Unsupported SUM clears the previous proof', get('join-contributor').hidden && !resultSQL.querySelector('.qb-finding'));
            pasteJoin(groupedSQL.replace(';', ' HAVING COUNT(*) > 1;'));
            checkSQL.click();
            record('HAVING clears all count findings', !resultSQL.querySelector('.qb-finding') && get('join-choice').hidden &&
                resultSQL.textContent.includes('HAVING'));
            pasteJoin(whereSQL.replace(';', ' OR g.ActiveFlag = 2;'));
            checkSQL.click();
            record('unsupported WHERE cannot inherit a preservation claim', !resultSQL.querySelector('.qb-finding') &&
                get('join-choice').hidden && resultSQL.textContent.includes('OR'));
            pasteJoin(pastedSQL.replace('g.StudentId =', 'g.GuardianId ='));
            checkSQL.click();
            record('no substitution for the wrong child key', !resultSQL.querySelector('.qb-finding') &&
                resultSQL.textContent.includes('No exact declared foreign key'));
            pasteJoin(pastedSQL + ' [<img src=x onerror=alert(1)>]');
            checkSQL.click();
            resultSQL.querySelector('button').click();
            record('hostile token remains literal in query, message and evidence', !dialogSQL.querySelector('img') &&
                get('join-evidence').textContent.includes('<img'));
            get('join-close').click();
            pick('DBO.STUDENT', 'StudentId');
            pick('DBO.GUARDIAN', 'GuardianId');
            const originalBuilder = sql();
            launch.focus();
            launch.click();
            pasteJoin(pastedSQL);
            checkSQL.click();
            escapeJoin();
            record('closing pasted review restores the exact builder query and focus', !dialogSQL.open && d.activeElement === launch && originalBuilder.includes('JOIN') && sql() === originalBuilder &&
                editor.value === schoolDDL, sql());
            launch.click();
            record('reopening keeps only the draft', draftSQL.value === pastedSQL && !resultSQL.textContent && !intentSQL.value);
            checkSQL.click();
            const expired = resultSQL.querySelector('button');
            editor.value = schoolDDL.padEnd(100000, ' ');
            editor.dispatchEvent(new Event('input'));
            record('pasted DDL pauses at the exact threshold', checkSQL.disabled && get('join-status').textContent.includes('Refresh'));
            editor.value += ' '.repeat(100001);
            editor.dispatchEvent(new Event('input'));
            expired.click();
            record('paused DDL invalidates pasted results synchronously', checkSQL.disabled && !resultSQL.textContent &&
                get('join-evidence').hidden && get('join-status').textContent.includes('Refresh'));
            editor.value = schoolDDL.replace('StudentId INT NOT NULL,', 'StudentId INT NOT NULL UNIQUE,');
            get('btn-erd-draw').click();
            checkSQL.click();
            intentSQL.value = 'exactly';
            intentSQL.dispatchEvent(new Event('change'));
            record('refreshed DDL uses the new unique child key', draftSQL.value === pastedSQL &&
                resultSQL.querySelectorAll('.risk').length === 1 && !!resultSQL.querySelector('[data-rule="inclusion"].risk'));
            get('join-clear').click();
            record('clear removes the draft, intent and findings', !draftSQL.value && !intentSQL.value && !resultSQL.textContent && checkSQL.disabled);
            get('join-close').click();
            get('btn-qb-close').click();
            editor.value = 'CREATE TABLE dbo.Student(Id INT PRIMARY KEY,Email VARCHAR(80));\n' +
                'CREATE TABLE archive.Student(Id INT PRIMARY KEY,Email VARCHAR(80));\n' +
                'CREATE TABLE dbo.Enrolment(StudentId INT,BackupStudentId INT);\n' +
                'CREATE TABLE dbo.[A.B]([C.D] INT);';
            get('btn-erd-draw').click();
            function searchFor(value) {
                findBox.value = value;
                findBox.dispatchEvent(new Event('input'));
                return d.querySelectorAll('#erd-find-results button');
            }
            function findKey(key, shiftKey = false) {
                findBox.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
            }
            record('unqualified search finds both schemas', searchFor('Email').length === 2);
            record('owner hits do not imply every column matches', searchFor('Student').length === 4);
            record('no fallback from a missing qualified name', !searchFor('missing.Student.Email').length);
            record('quoted dots preserve identifier boundaries', searchFor('dbo.[A.B].[C.D]').length === 1 &&
                !searchFor('dbo.A.B.C.D').length);
            if (!get('erd-compact').checked)
                get('erd-compact').click();
            searchFor('dbo.student.email');
            findKey('Enter');
            const declaration = d.querySelector('.find-declaration button');
            declaration === null || declaration === void 0 ? void 0 : declaration.click();
            record('compact Find selects the right schema and declaration', !d.querySelector('#erd-cards li.col-match') && !!declaration &&
                editor.selectionStart === editor.value.indexOf('Email') &&
                editor.value.slice(editor.selectionStart, editor.selectionEnd) === 'Email VARCHAR(80)' &&
                ((_a = get('impact-column')) === null || _a === void 0 ? void 0 : _a.value) === 'Email');
            findKey('Escape');
            if (get('erd-compact').checked)
                get('erd-compact').click();
            const cols = searchFor('StudentId');
            findKey('Enter');
            record('exact column precedes substring on same card', cols.length === 2 &&
                ((_b = d.querySelector('.find-current')) === null || _b === void 0 ? void 0 : _b.getAttribute('data-column')) === 'StudentId');
            findKey('Enter', true);
            record('reverse traversal wraps to second column on same card', ((_c = d.querySelector('.find-current')) === null || _c === void 0 ? void 0 : _c.getAttribute('data-column')) === 'BackupStudentId');
            const staleJump = d.querySelector('.find-declaration button');
            editor.value = 'CREATE TABLE other(Code INT);';
            editor.dispatchEvent(new Event('input'));
            staleJump === null || staleJump === void 0 ? void 0 : staleJump.click();
            record('stale results cannot act even during debounce', !d.querySelector('.find-current') &&
                !d.querySelector('#erd-find-results button') && editor.selectionStart === editor.selectionEnd);
            editor.value = 'CREATE TABLE dbo.Many(' + Array.from({ length: 51 }, (_, i) => 'Field' + i + ' INT').join(',') + ');';
            get('btn-erd-draw').click();
            const page = searchFor('Field');
            record('broad results bound the list without truncating its total', page.length === 25 && get('erd-find-count').textContent.includes('51 hits'));
            findKey('ArrowUp');
            record('arrow navigation reaches the last page from the first result', d.activeElement === d.querySelector('#erd-find-results button:last-child') &&
                d.activeElement.textContent.includes('Field9'));
            findKey('Escape');
            const estateButton = get('btn-estate');
            editor.value = 'CREATE TABLE core.P(Id INT PRIMARY KEY); CREATE TABLE ops.C(' +
                'Pid INT,Other INT REFERENCES Missing(Id),CONSTRAINT OneFK FOREIGN KEY(Pid) REFERENCES core.P(Id),' +
                'CONSTRAINT TwoFK FOREIGN KEY(Pid) REFERENCES core.P(Id));';
            get('btn-erd-draw').click();
            const erBefore = get('erd-mermaid-out').textContent;
            const oldLayout = Array.from(d.querySelectorAll('.erd-card'), n => n.style.cssText);
            estateButton.focus();
            estateButton.click();
            const overviewTotals = Array.from(d.querySelectorAll('.estate-totals b'), n => n.textContent);
            record('overview distinguishes definitions, components, links, declarations and unverified targets', overviewTotals.join(',') === '2,1,1,3,1', overviewTotals);
            const follow = d.querySelector('.estate-follow');
            record('parent exposes the inverse role', !!follow && d.querySelector('.estate-details').textContent.includes('Referenced by'));
            follow.click();
            const acrossGroups = get('estate-search');
            acrossGroups.value = 'ops.C';
            acrossGroups.dispatchEvent(new Event('input'));
            acrossGroups.value = '';
            acrossGroups.dispatchEvent(new Event('input'));
            record('clearing the search retains the inspected object', ((_d = d.querySelector('.estate-details h3')) === null || _d === void 0 ? void 0 : _d.textContent) === 'ops.C');
            const mode = get('estate-grouping');
            mode.value = 'component';
            mode.dispatchEvent(new Event('change'));
            record('cross-group navigation retains the active child while regrouping', ((_e = d.querySelector('.estate-details h3')) === null || _e === void 0 ? void 0 : _e.textContent) === 'ops.C' &&
                d.querySelectorAll('.estate-groups .estate-row').length === 1 &&
                d.querySelector('.estate-details').textContent.includes('References') &&
                d.querySelector('.estate-warning').textContent.includes('Missing definition'));
            const missingOnly = d.querySelector('.estate-controls input[type=checkbox]');
            missingOnly.click();
            record('unverified filter narrows only the list', d.querySelectorAll('.estate-objects .estate-row').length === 1 &&
                get('erd-mermaid-out').textContent === erBefore &&
                Array.from(d.querySelectorAll('.erd-card'), n => n.style.cssText).join() === oldLayout.join());
            const evidence = Array.from(d.querySelectorAll('.estate-details article button'))
                .find(b => b.textContent.includes('TwoFK'));
            evidence === null || evidence === void 0 ? void 0 : evidence.click();
            record('overview selects the exact second constraint and closes', !!evidence && !get('estate-dialog').open &&
                editor.value.slice(editor.selectionStart, editor.selectionEnd).includes('TwoFK'));
            estateButton.click();
            editor.value = 'CREATE TABLE X (Code INT);'.padEnd(100000, ' ');
            editor.dispatchEvent(new Event('input'));
            record('paused DDL closes the overview and disables stale actions', estateButton.disabled && !get('estate-dialog').open);
            editor.value = 'CREATE TABLE core.Hub(Id INT PRIMARY KEY);\n' +
                Array.from({ length: 70 }, (_, i) => 'CREATE TABLE ops.C' + i + '(Pid INT REFERENCES core.Hub(Id));').join('\n');
            get('btn-erd-draw').click();
            const browserBar = d.querySelector('.neighbourhood');
            const nav = (name) => Array.from(browserBar.querySelectorAll('button')).find(b => b.textContent === name);
            const paths = () => d.querySelectorAll('#erd-overlay path[data-relationship]').length;
            record('large ERDs start grouped without cards, routes or full Mermaid', !!get('estate-start-search') && !d.querySelector('.erd-card') && !paths() &&
                !get('erd-mermaid-out').textContent.includes('erDiagram'));
            d.querySelector('.estate-start .estate-details > button').click();
            record('ERD neighbourhood bounds cards, routed paths and Mermaid', d.querySelectorAll('.erd-card').length === 60 && paths() === 59 &&
                get('erd-mermaid-out').textContent.includes('11 objects and 11 links omitted'));
            nav('Next').click();
            const lastPage = get('erd-mermaid-out').textContent;
            record('last page contains only the remaining neighbours', paths() === 11 && d.querySelectorAll('.erd-card').length === 12);
            nav('Pin & follow').click();
            record('following keeps the connecting path', paths() === 1 && browserBar.textContent.includes('Trail 1–2 of 2'));
            nav('Back').click();
            record('Back restores the previous ERD page', lastPage === get('erd-mermaid-out').textContent);
            searchFor('ops.C0.Pid');
            const routes = get('erd-overlay');
            const changes = new MutationObserver(() => { });
            changes.observe(routes, { childList: true });
            findKey('Enter');
            const writes = changes.takeRecords();
            changes.disconnect();
            record('Find publishes the complete route and its labels in one synchronous update', writes.length === 1 && writes[0].addedNodes.length === routes.childNodes.length &&
                !!routes.querySelector('text') && paths() === 1);
            record('Find can reveal a column outside the current page', paths() === 1 &&
                get('erd-inspector').textContent.includes('ops.C0'));
            findKey('Escape');
            record('Find restores the last page', get('erd-mermaid-out').textContent === lastPage);
            get('btn-erd-query').click();
            get('erd-z-fit').click();
            record('Fit and query mode keep the projection', paths() === 11 && d.querySelectorAll('.erd-card').length === 12);
            get('btn-qb-close').click();
            editor.value = 'CREATE TABLE NewInput (Id INT);'.padEnd(100000, ' ');
            editor.dispatchEvent(new Event('input'));
            record('paused edits invalidate the neighbourhood', browserBar.hidden && !d.querySelector('.erd-card') && !paths());
            const ringName = (i) => (i % 2 ? 'east' : 'west') + '.T' + String(i).padStart(2, '0');
            editor.value = Array.from({ length: 65 }, (_, i) => 'CREATE TABLE ' + ringName(i) +
                '(Id INT PRIMARY KEY, Peer INT REFERENCES ' + ringName((i + 1) % 65) + '(Id));').join('\n');
            get('btn-erd-draw').click();
            get('estate-start-cycles').click();
            const inline = d.querySelector('.estate-start');
            const cycleSteps = inline.querySelector('.estate-path');
            record('a cross-schema cycle covers the full estate with a bounded evidence page', inline.querySelector('.estate-order-summary').textContent.includes('1 cycle group') &&
                cycleSteps.textContent.includes('65 steps') && cycleSteps.querySelectorAll('article').length === 20 &&
                !d.querySelector('.erd-card') && !paths());
            cycleSteps.querySelector('.estate-pager button:last-child').click();
            const cycleSource = cycleSteps.querySelector('article button');
            cycleSource.click();
            record('the second path page links to the exact FK', cycleSteps.textContent.includes('21–40') &&
                editor.value.slice(editor.selectionStart, editor.selectionEnd).includes('REFERENCES west.T22'));
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            record('Escape returns focus to the same evidence page', d.activeElement === cycleSource);
            inline.querySelector('.estate-order-members button').click();
            record('opening a cycle member keeps a bounded one-hop drawing', paths() === 2 && d.querySelectorAll('.erd-card').length === 3);
            get('erd-z-fit').click();
            nav('Back').click();
            record('Back restores the same cycle evidence without redrawing the full ring', cycleSteps.textContent.includes('21–40') && !paths() && inline.contains(cycleSource));
            editor.value = 'CREATE TABLE dbo.A(Id INT PRIMARY KEY,B INT REFERENCES dbo.B(Id));' +
                'CREATE TABLE dbo.B(Id INT PRIMARY KEY,A INT REFERENCES other.A(Id));';
            get('btn-erd-draw').click();
            estateButton.click();
            get('estate-cycles').click();
            record('a name-only return edge cannot close a confirmed cycle', get('estate-dialog').textContent.includes('No confirmed cycles') &&
                get('estate-dialog').textContent.includes('1 unverified link excluded') && !d.querySelector('.estate-path article'));
            get('estate-dialog').close();
            frame.style.width = '320px';
            get('btn-erd-sample').click();
            get('lesson-confirm-apply').click();
            await wait(250);
            const fitCanvas = get('erd-canvas');
            fitCanvas.scrollIntoView({ block: 'center' });
            const fitRect = fitCanvas.getBoundingClientRect();
            get('erd-z-fit').click();
            const fittedCards = Array.from(d.querySelectorAll('.erd-card'), card => card.getBoundingClientRect());
            record('first ERD Fit after scrolling fits all sample cards above the controls', fitRect.height > 0 && fitRect.bottom <= get('erd-z-fit').getBoundingClientRect().top &&
                fittedCards.length === 5 && fittedCards.every(rect => rect.left >= fitRect.left - 1 && rect.right <= fitRect.right + 1 &&
                rect.top >= fitRect.top - 1 && rect.bottom <= fitRect.bottom + 1));
            const fittedZoom = get('erd-zoom-val').textContent;
            get('erd-z-fit').click();
            record('repeated Fit keeps the same ERD zoom', get('erd-zoom-val').textContent === fittedZoom);
            frame.style.width = '390px';
            editor.value = '-- row\n'.repeat(500) + 'CREATE TABLE dbo.T (id INT);';
            editor.dispatchEvent(new Event('input'));
            const createStart = editor.value.indexOf('CREATE');
            editor.setSelectionRange(createStart, createStart + 6);
            editor.scrollTop = editor.scrollHeight;
            const stackedScroll = editor.scrollTop;
            get('tab-erd-mermaid').click();
            get('go-diagram').click();
            record('stacked diagram opens with Find and compact layout settings available', d.activeElement === get('tab-erd-diagram') && get('view-erd-diagram').classList.contains('active') &&
                get('erd-find').offsetWidth > 0 && get('erd-layout-menu').contains(get('erd-compact')));
            get('back-sql').click();
            record('long DDL stays bounded and retains its selected text on return', d.activeElement === editor && stackedScroll > 0 && editor.scrollTop === stackedScroll &&
                editor.clientHeight <= 440 && editor.value.slice(editor.selectionStart, editor.selectionEnd) === 'CREATE');
            finish();
        })().catch(function (err) {
            record('suite completed without exceptions', false, String(err && err.stack || err));
            finish();
        });
    }
})();
//# sourceMappingURL=erd-ui.js.map