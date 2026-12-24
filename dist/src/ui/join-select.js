"use strict";
/* The draft is local to this dialog. It never becomes a builder selection,
   generated query, saved query or executable example. */
function createPastedJoinView(current, render) {
    const get = (id) => document.getElementById('join-' + id);
    const dialog = get('dialog');
    const open = document.getElementById('btn-review-sql');
    const input = get('sql');
    const highlight = sqlHighlight(input);
    const check = get('check');
    const choice = get('expectation');
    const profile = get('profile');
    const example = get('example');
    const once = get('once');
    const result = get('result'), evidence = get('evidence'), excerpt = evidence.querySelector('pre');
    let trigger;
    let lastKey = '', revision = 0, ddlRevision = 0;
    let pending = false, composing = false;
    function closeExample() {
        if (example.open && example.dataset.pasted === 'true')
            example.close();
    }
    function hideEvidence(restore = false) {
        evidence.hidden = true;
        excerpt.replaceChildren();
        get('location').textContent = 'Source evidence';
        if (restore)
            trigger === null || trigger === void 0 ? void 0 : trigger.focus();
        trigger = undefined;
    }
    function reset() {
        revision++;
        closeExample();
        hideEvidence();
        result.replaceChildren();
        choice.onchange = null;
        once.onchange = null;
        once.checked = false;
        get('contributor').hidden = true;
        get('source-key').textContent = '';
        get('choice').hidden = true;
        get('key').textContent = '';
        const schema = current();
        get('context').textContent = profile.selectedOptions[0].textContent + ' · DDL revision ' + ddlRevision;
        const reason = pending || !schema ? 'Refresh the ERD before checking this query.' :
            !schema.text.trim() ? 'Load CREATE TABLE declarations in the ERD first.' :
                !input.value.trim() ? 'Paste a SELECT to check how many rows each parent key can return.' : '';
        check.disabled = !!reason || composing;
        get('status').textContent = reason || (profile.value === 'sqlite' ?
            'Use main.Table for declarations and joins, and REFERENCES Table without main.' :
            'Choose Check query to verify the written join and its declarations.');
    }
    function clearIntent() {
        lastKey = '';
        choice.value = '';
    }
    function inspect(button, item, text) {
        const { start, end } = item.span;
        const line = text.slice(0, start).split('\n').length;
        const mark = document.createElement('mark');
        mark.textContent = text.slice(start, end);
        // Keep context local even when a large DDL snapshot occupies a single line.
        const before = Math.max(text.lastIndexOf('\n', start - 1) + 1, start - 160);
        const next = text.indexOf('\n', end);
        const after = Math.min(next < 0 ? text.length : next, end + 160);
        excerpt.replaceChildren(text.slice(before, start), mark, text.slice(end, after));
        get('location').textContent = item.source + ' · ' + item.label + ' · Line ' + line;
        trigger = button;
        evidence.hidden = false;
        excerpt.scrollTop = 0;
        get('return').focus({ preventScroll: true });
        evidence.scrollIntoView({ block: 'nearest' });
    }
    function run() {
        var _a, _b, _c, _d, _e;
        const schema = current();
        if (!dialog.open || !schema || check.disabled || pending)
            return;
        const sql = input.value, ddl = schema.text, ticket = ++revision;
        const dialect = profile.value;
        const review = reviewPastedJoin(schema, sql, '', dialect);
        if (lastKey !== review.key)
            clearIntent();
        lastKey = review.key || '';
        get('key').textContent = lastKey;
        get('choice').hidden = !lastKey;
        const filter = (_a = review.bounds) === null || _a === void 0 ? void 0 : _a.filter;
        const context = [];
        const sum = (_b = review.bounds) === null || _b === void 0 ? void 0 : _b.sum;
        get('source-key').textContent = (sum === null || sum === void 0 ? void 0 : sum.key) || '';
        if (((_c = review.bounds) === null || _c === void 0 ? void 0 : _c.counts) || sum)
            context.push('Grouped by ' + review.key);
        if (filter)
            context.push(filter.placement + ' filter on ' + ((_d = review.bounds) === null || _d === void 0 ? void 0 : _d.child) + ' · ' + filter.condition);
        get('status').textContent = context.join(' · ');
        const valid = () => ticket === revision && dialog.open && current() === schema && input.value === sql && dialect === profile.value;
        // A different expectation changes warnings only. Avoid parsing a large
        // DDL snapshot a second time when the user makes the first choice.
        function show() {
            if (!valid())
                return;
            closeExample();
            hideEvidence();
            const expectation = choice.value;
            get('contributor').hidden = !sum || !expectation;
            const findings = review.bounds ? pastedJoinFindings(review.bounds, expectation, once.checked) : [];
            result.replaceChildren(render(Object.assign(Object.assign({}, review), { expectation, findings }), true));
            const model = review.example;
            if (model && expectation) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn primary';
                button.dataset.action = 'pasted-example';
                button.setAttribute('aria-haspopup', 'dialog');
                button.textContent = 'Show example';
                const currentReview = () => valid() && result.contains(button) && choice.value === expectation;
                button.onclick = function () {
                    if (!currentReview() || example.open)
                        return;
                    hideEvidence();
                    const links = review.evidence.filter(item => item.label.includes('ON equality') || item.label.includes('Foreign key'))
                        .map(item => ({ label: item.source + ' · ' + item.label,
                        inspect: () => inspect(button, item, item.source === 'SQL' ? sql : ddl) }));
                    showJoinExample(example, searchBoundExamples(model, expectation), expectation, dialect, { valid: currentReview, links });
                };
                result.insertBefore(button, result.querySelector('button'));
            }
            for (const button of Array.from(result.querySelectorAll('button[data-evidence]'))) {
                const item = review.evidence[Number(button.getAttribute('data-evidence'))];
                button.onclick = function () {
                    if (valid() && result.contains(button))
                        inspect(button, item, item.source === 'SQL' ? sql : ddl);
                };
            }
        }
        choice.onchange = show;
        once.onchange = show;
        show();
        if (document.activeElement !== choice) {
            if (lastKey)
                choice.focus();
            else
                (_e = result.querySelector('button')) === null || _e === void 0 ? void 0 : _e.focus();
            get('heading').scrollIntoView({ block: 'nearest' });
        }
    }
    function close() {
        dialog.close();
        clearIntent();
        reset();
        open.focus({ preventScroll: true });
    }
    open.onclick = function () {
        reset();
        dialog.showModal();
        dialog.scrollTop = 0;
        highlight();
        input.focus({ preventScroll: true });
    };
    input.oninput = function () { highlight(); reset(); };
    profile.onchange = function () { clearIntent(); reset(); };
    input.addEventListener('compositionstart', function () { composing = true; reset(); });
    input.addEventListener('compositionend', function () { composing = false; reset(); });
    get('clear').onclick = function () {
        input.value = '';
        clearIntent();
        highlight();
        reset();
        input.focus();
    };
    get('return').onclick = function () { hideEvidence(true); };
    get('close').onclick = close;
    check.onclick = run;
    function handleEscape(event) {
        event.preventDefault();
        if (evidence.hidden)
            close();
        else
            hideEvidence(true);
    }
    dialog.oncancel = handleEscape;
    dialog.onkeydown = function (event) {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.isComposing)
            handleEscape(event);
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            run();
        }
    };
    return {
        invalidate: function () { pending = true; clearIntent(); reset(); },
        refresh: function () { pending = false; ddlRevision++; clearIntent(); reset(); }
    };
}
//# sourceMappingURL=join-select.js.map