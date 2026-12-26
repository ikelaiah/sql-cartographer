"use strict";
/* Shared workspace navigation and resizable pane divider.
   Works on any page with a `.wrap` grid and a `#splitter` element between the
   two panes. Pointer, double-click reset, and arrow-key resizing; the width is
   session-only and never persisted. */
(function () {
    var _a, _b;
    if (typeof document === 'undefined')
        return;
    var wrap = document.querySelector('.wrap');
    var splitter = document.getElementById('splitter');
    if (!wrap || !splitter)
        return;
    const editor = wrap.querySelector('.editor textarea');
    const diagramTab = wrap.querySelector('.output-head [role="tab"]');
    const header = document.querySelector('.top');
    function reveal(target) {
        const top = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
        const pane = target.closest('.pane');
        target.focus({ preventScroll: true });
        window.scrollBy(0, pane.getBoundingClientRect().top - top);
    }
    (_a = document.getElementById('go-diagram')) === null || _a === void 0 ? void 0 : _a.addEventListener('click', () => {
        diagramTab.click();
        reveal(diagramTab);
    });
    (_b = document.getElementById('back-sql')) === null || _b === void 0 ? void 0 : _b.addEventListener('click', () => {
        // Focus can scroll the textarea to the caret even with preventScroll.
        const { scrollTop, scrollLeft } = editor;
        reveal(editor);
        editor.scrollTop = scrollTop;
        editor.scrollLeft = scrollLeft;
    });
    var MIN_LEFT = 240, MIN_RIGHT = 260, SPLITTER = 7;
    var dragging = false, startX = 0, startLeft = 0;
    function leftWidth() {
        var pane = wrap.querySelector('.pane');
        return pane ? pane.getBoundingClientRect().width : 0;
    }
    function setLeft(width) {
        var rect = wrap.getBoundingClientRect();
        var max = Math.max(MIN_LEFT, rect.width - MIN_RIGHT - SPLITTER);
        var value = Math.max(MIN_LEFT, Math.min(width, max));
        wrap.style.setProperty('--pane-left', value + 'px');
    }
    function reset() {
        wrap.style.removeProperty('--pane-left');
    }
    splitter.addEventListener('pointerdown', function (event) {
        if (event.button !== 0)
            return;
        dragging = true;
        startX = event.clientX;
        startLeft = leftWidth();
        splitter.classList.add('active');
        event.preventDefault();
    });
    document.addEventListener('pointermove', function (event) {
        if (!dragging)
            return;
        setLeft(startLeft + event.clientX - startX);
    });
    var stop = function () {
        if (!dragging)
            return;
        dragging = false;
        splitter.classList.remove('active');
    };
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
    splitter.addEventListener('dblclick', reset);
    splitter.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setLeft(leftWidth() - 24);
        }
        else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setLeft(leftWidth() + 24);
        }
        else if (event.key === 'Home') {
            event.preventDefault();
            reset();
        }
    });
    window.addEventListener('resize', function () {
        // A stacked pane spans the page. Retain the last desktop width.
        const width = wrap.style.getPropertyValue('--pane-left');
        if (splitter.offsetWidth && width)
            setLeft(parseFloat(width));
    });
})();
//# sourceMappingURL=splitter.js.map