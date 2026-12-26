"use strict";
/* Resolve appearance before the first paint. Only the explicit choice travels
   between pages, including when the runtime is opened from local files. */
const pageTheme = (() => {
    const root = document.documentElement;
    const system = window.matchMedia('(prefers-color-scheme: light)');
    function readChoice() {
        const values = location.hash.slice(1).split('&').filter(part => part.startsWith('theme='));
        if (values.length !== 1)
            return 'system';
        const value = values[0].slice(6);
        return value === 'light' || value === 'dark' ? value : 'system';
    }
    let choice = readChoice();
    const resolve = () => choice === 'system' ? (system.matches ? 'light' : 'dark') : choice;
    root.dataset.theme = resolve();
    document.addEventListener('DOMContentLoaded', () => {
        const toggle = document.getElementById('theme-toggle');
        const menu = document.getElementById('theme-options');
        const summary = menu.querySelector('summary');
        const buttons = menu.querySelectorAll('button');
        function update() {
            const theme = resolve(), changed = theme !== root.dataset.theme;
            root.dataset.theme = theme;
            const action = theme === 'light' ? 'Dark mode' : 'Light mode';
            toggle.setAttribute('aria-label', 'Switch to ' + action.toLowerCase());
            toggle.title = 'Switch to ' + action.toLowerCase();
            toggle.querySelector('.theme-label').textContent = action;
            buttons.forEach(button => {
                button.setAttribute('aria-pressed', String(button.id === 'theme-' + choice));
            });
            document.querySelectorAll('.mode-link').forEach(link => {
                link.hash = choice === 'system' ? '' : 'theme=' + choice;
            });
            if (changed)
                document.dispatchEvent(new Event('themechange'));
        }
        function choose(next) {
            choice = next;
            const parts = location.hash.slice(1).split('&').filter(part => part && !part.startsWith('theme='));
            if (next !== 'system')
                parts.push('theme=' + next);
            const url = new URL(location.href);
            url.hash = parts.join('&');
            // Restricted contexts can reject history updates. Still switch in place
            // and carry the preference through navigation without using storage.
            try {
                history.replaceState(history.state, '', url.href);
            }
            catch (error) {
                if (!(error instanceof DOMException) || error.name !== 'SecurityError')
                    throw error;
                console.warn('Theme changed, but this browser could not update the address.');
            }
            update();
        }
        function close() {
            menu.open = false;
            summary.focus({ preventScroll: true });
        }
        toggle.onclick = () => choose(resolve() === 'light' ? 'dark' : 'light');
        for (const value of ['system', 'light', 'dark']) {
            document.getElementById('theme-' + value).onclick = () => {
                choose(value);
                close();
            };
        }
        menu.addEventListener('keydown', event => {
            if (event.key === 'Escape' && menu.open) {
                event.preventDefault();
                close();
            }
        });
        document.addEventListener('click', event => {
            if (!menu.contains(event.target))
                menu.open = false;
        });
        document.addEventListener('focusin', event => {
            if (!menu.contains(event.target))
                menu.open = false;
        });
        system.addEventListener('change', () => { if (choice === 'system')
            update(); });
        window.addEventListener('hashchange', () => {
            choice = readChoice();
            update();
        });
        update();
    });
    return { get light() { return root.dataset.theme === 'light'; } };
})();
//# sourceMappingURL=theme.js.map