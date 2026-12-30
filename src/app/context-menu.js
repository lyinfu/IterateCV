// A context menu: sections of items, separated by lines. An item runs an action;
// a group is a label over the items it holds, indented, as in
// "Open in new tab" over the views a file can be opened in.
// The arrow keys, Home and End, or the pointer, move through the items; Escape and Tab close the
// menu and return the focus to what it was opened from.

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
};

// Closes the menu shown, if any; `restoreFocus` returns the focus to what it was opened from.
let closeShown = null;

/**
 * Shows a menu of `sections` at `point` ({x, y} in the viewport), opened from `anchor`.
 * Each section is a list of items ({label, run, title?, disabled?}) and groups ({label, items}).
 * A disabled item can still be reached and is announced as unavailable, its title as the reason;
 * choosing it does nothing.
 */
export function showContextMenu(sections, { point, anchor }) {
    closeShown?.({ restoreFocus: false });
    const menu = el('div', { className: 'context-menu', role: 'menu' });
    const run = item => {
        close({ restoreFocus: true });
        item.run();
    };
    sections.filter(section => section.length).forEach((section, index) => {
        if (index) menu.append(el('div', { className: 'context-menu__separator', role: 'separator' }));
        for (const entry of section) menu.append(entry.items ? renderGroup(entry, run) : renderItem(entry, run));
    });
    const items = () => [...menu.querySelectorAll('[role="menuitem"]')];

    // The item under the pointer takes the focus, so one item is marked, however it was reached.
    menu.addEventListener('pointermove', e => {
        const item = e.target.closest('[role="menuitem"]');
        if (item && item !== document.activeElement) item.focus();
    });
    menu.addEventListener('keydown', e => {
        const list = items();
        const at = list.indexOf(document.activeElement);
        const moves = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 };
        if (e.key in moves) {
            e.preventDefault();
            list.at(moves[e.key] % list.length)?.focus();
        } else if (e.key === 'Escape' || e.key === 'Tab') {
            e.preventDefault();
            close({ restoreFocus: true });
        }
    });

    const closeOnOutsidePointer = e => { if (!menu.contains(e.target)) close({ restoreFocus: false }); };
    const closeOnScroll = e => { if (!menu.contains(e.target)) close({ restoreFocus: false }); };
    const closeQuietly = () => close({ restoreFocus: false });
    function close({ restoreFocus }) {
        if (closeShown !== close) return;
        closeShown = null;
        menu.remove();
        document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
        document.removeEventListener('scroll', closeOnScroll, true);
        window.removeEventListener('resize', closeQuietly);
        window.removeEventListener('blur', closeQuietly);
        if (restoreFocus) anchor.focus();
    }
    closeShown = close;
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    document.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', closeQuietly);
    window.addEventListener('blur', closeQuietly);

    document.body.append(menu);
    placeWithinViewport(menu, point);
    items()[0]?.focus();
}

function renderItem({ label, run, title = '', disabled = false }, onRun) {
    const item = el('button', { type: 'button', role: 'menuitem', tabIndex: -1, textContent: label, title,
        onclick: () => { if (!disabled) onRun({ run }); } });
    if (disabled) {
        item.setAttribute('aria-disabled', 'true');
        if (title) {
            const reason = el('span', { className: 'context-menu__reason', id: `context-menu-reason-${crypto.randomUUID()}`, textContent: title, hidden: true });
            item.append(reason);
            item.setAttribute('aria-describedby', reason.id);
        }
    }
    return item;
}

function renderGroup({ label, items }, onRun) {
    const heading = el('div', { className: 'context-menu__heading', textContent: label });
    heading.id = `context-menu-group-${crypto.randomUUID()}`;
    const group = el('div', { role: 'group' }, heading, ...items.map(item => renderItem(item, onRun)));
    group.setAttribute('aria-labelledby', heading.id);
    return group;
}

// Opens down and to the right of the point, or up and to the left where the viewport ends.
function placeWithinViewport(menu, { x, y }) {
    const { width, height } = menu.getBoundingClientRect();
    const left = x + width > innerWidth ? Math.max(0, x - width) : x;
    const top = y + height > innerHeight ? Math.max(0, y - height) : y;
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
}
