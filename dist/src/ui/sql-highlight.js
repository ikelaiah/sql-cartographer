"use strict";
/* Keep native editing, undo, selection and copy on the textarea. The inert
   mirror uses the parser's offsets and draws only lines near the viewport. */
function sqlHighlight(editor) {
    var layer = document.createElement('pre'), content = document.createElement('code');
    layer.className = 'sql-highlight';
    layer.setAttribute('aria-hidden', 'true');
    layer.append(content);
    editor.before(layer);
    var words = new Set(('ADD ALL ALTER AND ANY AS ASC AUTHORIZATION BEGIN BETWEEN BREAK BY CALL CASE CATCH CHECK ' +
        'CLOSE COLUMN COMMIT CONSTRAINT CONTINUE CREATE CROSS CURRENT CURSOR DATABASE DEALLOCATE DECLARE DEFAULT DELETE ' +
        'DESC DISTINCT DO DROP ELSE ELSIF END EXCEPT EXEC EXECUTE EXISTS EXIT FETCH FIRST FOR FOREIGN FROM FULL FUNCTION ' +
        'GO GROUP HAVING IDENTITY IF IN INDEX INNER INSERT INTERSECT INTO IS JOIN KEY LANGUAGE LATERAL LEFT LIKE LIMIT LOOP ' +
        'MERGE NEXT NOCOUNT NOT NULL OF OFFSET ON OPEN OR ORDER OUT OUTER OUTPUT OVER PARTITION PRIMARY PRINT PROC PROCEDURE ' +
        'RAISE RAISERROR RECURSIVE REFERENCES REPLACE RETURN RETURNING RETURNS REVOKE RIGHT ROLLBACK ROW ROWS SCHEMA SELECT ' +
        'SET TABLE TEMP THEN THROW TOP TRAN TRANSACTION TRIGGER TRY UNION UNIQUE UPDATE USE USING VALUES VIEW WHEN WHERE ' +
        'WHILE WITH TRUE FALSE LOCAL FAST_FORWARD ONLY INOUT OUT SQL SECURITY EXCEPTION HANDLER').split(' '));
    var types = /^(BIGINT|BINARY|BIT|BLOB|BOOLEAN|CHAR|CLOB|DATE|DATETIME2?|DECIMAL|DOUBLE|FLOAT|INT|INTEGER|INTERVAL|JSONB?|MONEY|NCHAR|NUMERIC|NVARCHAR|REAL|SMALLINT|TEXT|TIME|TIMESTAMP|TINYINT|UUID|VARBINARY|VARCHAR|XML)$/;
    var source = '', tokens = [], lines = [0], top = -1, bottom = -1, composing = false;
    function resize() {
        layer.style.left = editor.offsetLeft + 'px';
        layer.style.top = editor.offsetTop + 'px';
        layer.style.width = editor.clientWidth + 'px';
        layer.style.height = editor.clientHeight + 'px';
        content.style.minWidth = editor.scrollWidth + 'px';
        content.style.minHeight = editor.scrollHeight + 'px';
        paint();
    }
    function paint() {
        var _a, _b;
        if (!source || layer.hidden || composing)
            return;
        var height = parseFloat(getComputedStyle(editor).lineHeight);
        if (!height || !editor.clientWidth)
            return;
        var overscan = 3;
        var first = Math.max(0, Math.floor(editor.scrollTop / height) - overscan);
        var end = (_a = lines[first + Math.ceil(editor.clientHeight / height) + 2 * overscan + 1]) !== null && _a !== void 0 ? _a : source.length;
        if (top !== first || bottom !== end) {
            draw((_b = lines[first]) !== null && _b !== void 0 ? _b : 0, end);
            top = first;
            bottom = end;
        }
        layer.scrollLeft = editor.scrollLeft;
        layer.scrollTop = editor.scrollTop - first * height;
    }
    function draw(start, end) {
        var _a, _b, _c;
        var frag = document.createDocumentFragment();
        function piece(a, b, kind) {
            if (b <= a)
                return;
            var value = source.slice(a, b);
            if (!kind || !value.trim()) {
                frag.append(value);
                return;
            }
            var span = document.createElement('span');
            span.className = 'sql-' + kind;
            span.textContent = value;
            frag.append(span);
        }
        // Token gaps contain whitespace and comments, including nested comments.
        var lo = 0, hi = tokens.length;
        while (lo < hi) {
            var mid = (lo + hi) >>> 1;
            if (tokens[mid].end <= start)
                lo = mid + 1;
            else
                hi = mid;
        }
        var pos = start;
        for (var i = lo; i < tokens.length && tokens[i].pos < end; i++) {
            var t = tokens[i], kind = '';
            piece(pos, t.pos, 'comment');
            if (t.type === 'str' || t.type === 'dollar')
                kind = 'string';
            else if (t.type === 'num')
                kind = 'number';
            else if (t.type === 'word') {
                if (words.has(t.u))
                    kind = 'keyword';
                else if (types.test(t.u))
                    kind = 'type';
                else if (/^[@:#]/.test(t.v))
                    kind = 'variable';
                else if (((_a = tokens[i + 1]) === null || _a === void 0 ? void 0 : _a.v) === '(' && ((_b = tokens[i - 1]) === null || _b === void 0 ? void 0 : _b.v) !== '.' && ((_c = tokens[i - 1]) === null || _c === void 0 ? void 0 : _c.u) !== 'TABLE')
                    kind = 'function';
            }
            pos = Math.min(t.end, end);
            piece(Math.max(start, t.pos), pos, kind);
        }
        piece(pos, end, 'comment');
        content.replaceChildren(frag);
        editor.classList.add('sql-colored');
    }
    function update() {
        var text = editor.value;
        if (text === source) {
            paint();
            return;
        }
        source = text;
        top = -1;
        editor.classList.remove('sql-colored');
        // Preserve the existing large-input pause, including while typing.
        layer.hidden = !text || composing || largeInputPolicy(text.length).large;
        content.replaceChildren();
        tokens = [];
        lines = [0];
        if (layer.hidden)
            return;
        for (var i = 0; i < text.length; i++)
            if (text[i] === '\n')
                lines.push(i + 1);
        var parsed = tokenize(text);
        // The parser treats a dollar-quoted routine as one token. Highlight
        // its SQL body while leaving ordinary dollar-quoted literals intact.
        parsed.forEach(function (t, i) {
            var _a;
            if (t.type !== 'dollar' || !['AS', 'DO'].includes((_a = parsed[i - 1]) === null || _a === void 0 ? void 0 : _a.u)) {
                tokens.push(t);
                return;
            }
            var tag = t.v.slice(0, t.v.indexOf('$', 1) + 1);
            var start = t.pos + tag.length;
            var end = t.v.length >= 2 * tag.length && t.v.endsWith(tag) ? t.end - tag.length : t.end;
            tokens.push(Object.assign(Object.assign({}, t), { end: start }));
            for (const part of tokenize(text.slice(start, end))) {
                tokens.push(Object.assign(Object.assign({}, part), { pos: part.pos + start, end: part.end + start }));
            }
            if (end < t.end)
                tokens.push(Object.assign(Object.assign({}, t), { pos: end }));
        });
        resize();
    }
    editor.addEventListener('compositionstart', function () {
        composing = true;
        layer.hidden = true;
        editor.classList.remove('sql-colored');
    });
    editor.addEventListener('compositionend', function () { composing = false; source = ''; update(); });
    editor.addEventListener('scroll', paint);
    if (typeof ResizeObserver !== 'undefined')
        new ResizeObserver(resize).observe(editor);
    else
        window.addEventListener('resize', resize);
    return update;
}
//# sourceMappingURL=sql-highlight.js.map