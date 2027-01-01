// The page builder: a structured view of a page's sections and blocks, as an
// alternative to editing its YAML. It works on the editor's text: every
// change parses the text, edits the data, and writes YAML back with the same
// settings as the server, so Save, Revert and the preview work as for typing.
// Fields are edited in the Fields view or the text view; each row's ⋯ menu jumps to the text.
import * as yaml from '/vendor/js-yaml.mjs';
import { showContextMenu } from '/context-menu.js';
import { locate } from '/section-lines.js';
import { el } from '/ui.js';
import { actionRegistry } from '/actions.js';
import { bindShortcuts } from '/shortcuts.js';
import { APP_KEY, layered } from '/options.js';

export { locate };

const LOAD = { schema: yaml.CORE_SCHEMA };
const DUMP = { schema: yaml.CORE_SCHEMA, lineWidth: -1, noRefs: true, quotingType: '"' };
const DRAG_BLOCK = 'application/x-iteratecv-block'; // a block dragged from the sidebar
const DRAG_MOVE = 'application/x-iteratecv-move';   // something dragged inside the builder

export function parseYaml(text) {
    const data = yaml.load(text, LOAD);
    if (data === undefined || data === null) {
        return {};
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('the frontmatter must be a mapping of keys to values');
    }
    return data;
}

export function dumpYaml(data) {
    return yaml.dump(data, DUMP);
}

/** Same rules as lib/links.js. */
export function parseLink(value) {
    if (typeof value !== 'string') {
        return null;
    }
    const m = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(value);
    return m ? /^(.+?)\.icv(?:\.md)?$/.exec(m[1].trim().split('/').pop())?.[1] ?? null : null;
}

export const DRAG_TYPES = { block: DRAG_BLOCK };

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Keys of an entry that belong to the entry itself, not to the block it renders.
const ENTRY_KEYS = ['use', 'remarks'];

/** The keys an entry sets for the block it renders: its overrides, or a whole block written in the page. */
const ownKeys = entry => Object.keys(entry).filter(key => !ENTRY_KEYS.includes(key));

/** Same rules as lib/extract.js: a block written in the page, or overrides of the one an entry uses. */
export function isExtractable(entry) {
    return isMapping(entry) && !('raw' in entry) && ownKeys(entry).length > 0;
}

/** Whether the Write view can show an entry's bullets: any block, used or written in the page. */
export const isWritable = entry => isMapping(entry) && !('raw' in entry);

// ---------- the view

// What the builder's bar and keys do (see /actions.js). The target is {inInput, canUndo, undo}:
// in a text field, such as a section's heading, the field's own undo comes first.
const BUILDER_ACTIONS = actionRegistry([
    { id: 'undo', label: 'Undo', title: 'Undo the last builder change', keys: 'Mod+Z',
        when: ({ inInput }) => !inInput, unavailable: ({ canUndo }) => !canUndo && 'Nothing to undo yet', run: ({ undo }) => undo() },
]);

const short = (text, n = 70) => {
    const s = String(text ?? '').replace(/\s+/g, ' ').trim();
    return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const plain = text => String(text ?? '').replace(/[*_~`]/g, '');

function firstContent(content) {
    let first = Array.isArray(content) ? content[0] : undefined;
    if (isMapping(first)) {
        first = Object.keys(first)[0];
    }
    return first === undefined || first === null ? '' : plain(first).split(/:\s/)[0];
}

/**
 * How the builder and the Write view name an entry: {label, badge, bad, id, extra}.
 * `ctx` gives blockInfo(id), {title, type} of a stored block or null, typeName(typeId),
 * and blockTitle(block), the value of the field that names a block of its type.
 */
export function describeEntry(entry, ctx) {
    if (!isMapping(entry)) {
        return { label: short(JSON.stringify(entry)), badge: 'not a block', bad: true };
    }
    if ('raw' in entry) {
        return { label: short(plain(entry.raw)) || '(empty)', badge: 'Markdown' };
    }
    if (entry.use !== undefined) {
        const id = parseLink(entry.use);
        const info = id ? ctx.blockInfo(id) : null;
        const overrides = ownKeys(entry);
        return {
            id,
            label: info?.title || id || String(entry.use),
            badge: info ? ctx.typeName(info.type) : 'missing',
            bad: !info,
            extra: overrides.length ? `overrides ${overrides.join(', ')}` : '',
        };
    }
    return {
        label: plain(ctx.blockTitle(entry) ?? entry.title ?? firstContent(entry.content)) || '(untitled)',
        badge: `${ctx.typeName(entry.type) || 'no type'} · in this page`,
        bad: !entry.type,
    };
}

/** A section's order as the select shows it, from the `sort` in effect: date, oldest, none, or custom (a rule). */
function orderOf(sort) {
    if (sort === true || sort === 'date') {
        return 'date';
    }
    if (sort === undefined || sort === null || sort === false || sort === 'none') {
        return 'none';
    }
    return sort === 'oldest' ? 'oldest' : 'custom';
}

/** Whether two option values mean the same, empty and false alike. */
const sameOption = (a, b) => JSON.stringify(a ?? false) === JSON.stringify(b ?? false);

/** A custom rule in a few words, for the select: "-EndDate, FormalName". */
function describeSort(sort) {
    const key = k => (isMapping(k)
        ? `${k.order === 'desc' ? '-' : ''}${[].concat(k.by).join('|')}${k.missing === 'first' ? ' (missing first)' : ''}`
        : String(k));
    return [].concat(sort).map(key).join(', ');
}

/**
 * Mounts the builder in `container`. `ctx` connects it to the app:
 *   getText(), setText(text)   the editor's YAML
 *   blockInfo(id)              {title, type} of a stored block, or null
 *   typeName(typeId)           a type's display name
 *   inheritedOptions(page)     the options a section of the page inherits (see lib/options.js)
 *   blockTitle(block)          the value of the field that names a block of its type
 *   openBlock(id)              opens a block record
 *   extractBlock(place)        makes a block from an entry: {section, entry, label, usedId}
 *   writeEntry(si, bi)         switches to the Write view on an entry's bullets
 *   showInText(line)           switches to the text view at a line (-1: just switch)
 */
export function mountBuilder(container, ctx) {
    const history = [];
    let drag = null; // {kind: 'section', si} | {kind: 'block', si, bi}
    let hint = '';
    // The sections whose options are shown, by index, kept while the builder is laid out again.
    const optionsShown = new Set();
    const marker = el('div', { className: 'b-drop' });

    function current() {
        try {
            return { data: parseYaml(ctx.getText()) };
        } catch (e) {
            return { error: e.message };
        }
    }

    function change(mutate, message = '') {
        const { data } = current();
        if (!data || ctx.readOnly) {
            return;
        }
        const before = ctx.getText();
        mutate(data);
        const after = dumpYaml(data);
        if (after !== before) {
            history.push(before);
            ctx.setText(after);
        }
        hint = message;
        render();
    }

    function undoTarget(focused = null) {
        return { inInput: focused?.tagName === 'INPUT', canUndo: history.length > 0, undo };
    }

    function undo() {
        if (history.length) {
            ctx.setText(history.pop());
            hint = '';
            render();
        }
    }

    function sectionsOf(data) {
        if (!Array.isArray(data.sections)) {
            data.sections = [];
        }
        return data.sections;
    }

    function blocksOf(section) {
        if (!Array.isArray(section.blocks)) {
            section.blocks = [];
        }
        return section.blocks;
    }

    // Drag starts only from a handle, so text in inputs can still be selected.
    function draggableFrom(item, handle, start) {
        if (ctx.readOnly) {
            return;
        }
        handle.addEventListener('mousedown', () => { item.draggable = true; });
        item.addEventListener('mouseup', () => { item.draggable = false; });
        item.addEventListener('dragstart', e => {
            if (!item.draggable) {
                return;
            }
            e.stopPropagation();
            drag = start();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData(DRAG_MOVE, '');
            item.classList.add('b-dragging');
        });
        item.addEventListener('dragend', () => {
            item.draggable = false;
            item.classList.remove('b-dragging');
            drag = null;
            marker.remove();
        });
    }

    /** Where a drop lands among `items` (elements), from the pointer's height. */
    function dropIndex(items, y) {
        const i = items.findIndex(item => {
            const r = item.getBoundingClientRect();
            return y < r.top + r.height / 2;
        });
        return i < 0 ? items.length : i;
    }

    function showMarker(list, items, index) {
        if (index < items.length) {
            list.insertBefore(marker, items[index]);
        } else {
            list.append(marker);
        }
    }

    /** The options a section of `data` inherits: the page's it is passed, and the defaults. */
    const inheritedBy = data => ctx.inheritedOptions(data)[APP_KEY];

    /**
     * Sets `key` under a section's `options.icv`, or takes it out when `value`
     * is what the section inherits; mappings left empty are taken out.
     */
    function setSectionOption(si, key, value) {
        change(data => {
            const s = sectionsOf(data)[si];
            s.options = isMapping(s.options) ? s.options : {};
            const app = isMapping(s.options[APP_KEY]) ? s.options[APP_KEY] : {};
            if (sameOption(value, inheritedBy(data)[key])) {
                delete app[key];
            } else {
                app[key] = value;
            }
            s.options[APP_KEY] = app;
            if (!Object.keys(app).length) {
                delete s.options[APP_KEY];
            }
            if (!Object.keys(s.options).length) {
                delete s.options;
            }
        });
    }

    /** Shows `sections` of menu items next to `anchor`, its ⋯ button, or at the pointer for a right-click. */
    function showMenu(anchor, sections, event = null) {
        const box = anchor.getBoundingClientRect();
        const point = event ? { x: event.clientX, y: event.clientY } : { x: box.left, y: box.bottom + 2 };
        showContextMenu(sections.map(items => items.filter(Boolean)), { point, anchor });
    }

    /** A ⋯ button that opens a menu, named for what it acts on. */
    const menuButton = (label, open) => {
        const button = el('button', { className: 'small b-more', textContent: '⋯', title: label, ariaLabel: label });
        button.setAttribute('aria-haspopup', 'menu');
        button.addEventListener('click', () => open(button));
        return button;
    };

    /**
     * A section's order, a menu on its heading, and its other settings, shown
     * one per line under the heading while its ⚙ is on: how it is laid out
     * (compact, and a CSS class for the theme). The ⚙ is marked while any is set.
     */
    function sectionSettings(section, si, inherited) {
        const own = isMapping(section?.options?.[APP_KEY]) ? section.options[APP_KEY] : {};
        const app = layered(inherited, section?.options)[APP_KEY];
        const from = key => (Object.hasOwn(own, key) ? '' : '; from the page or its defaults, until you set it here');
        const row = el('div', { className: 'b-section__options', id: `b-section-options-${si}`, hidden: !optionsShown.has(si) });

        const order = el('select', { className: 'b-order', title: `How blocks in this section are ordered in the CV${from('sort')}`, ariaLabel: 'Order', disabled: !!ctx.readOnly },
            el('option', { value: 'date', textContent: 'Newest first' }),
            el('option', { value: 'oldest', textContent: 'Oldest first' }),
            el('option', { value: 'none', textContent: 'As arranged' }));
        const currentOrder = orderOf(app.sort);
        if (currentOrder === 'custom') {
            // Written in the text editor; kept as it is unless another order is picked.
            order.append(el('option', { value: 'custom', textContent: `By ${describeSort(app.sort)}` }));
        }
        order.value = currentOrder;
        order.addEventListener('change', () => {
            if (order.value !== 'custom') {
                setSectionOption(si, 'sort', order.value === 'none' ? false : order.value);
            }
        });

        const compact = el('input', { type: 'checkbox', checked: app.compact === true, disabled: !!ctx.readOnly });
        compact.addEventListener('change', () => setSectionOption(si, 'compact', compact.checked));
        const cssClass = el('input', {
            type: 'text', className: 'b-class', value: own.class === undefined || own.class === null ? '' : String(own.class),
            readOnly: !!ctx.readOnly, placeholder: 'none', spellcheck: false,
        });
        cssClass.addEventListener('change', () => setSectionOption(si, 'class', cssClass.value.trim() || undefined));
        cssClass.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                cssClass.blur();
            }
        });
        row.append(
            el('label', { title: `Lays the section out more tightly, as the theme does it (cv-section--compact)${from('compact')}` }, compact, ' Compact'),
            el('label', { title: 'A CSS class for the section, for styles of your own' }, 'CSS class ', cssClass));

        const set = [own.compact === true ? 'compact' : '', own.class ? `class ${own.class}` : ''].filter(Boolean);
        const gear = el('button', {
            className: set.length ? 'small b-gear b-gear--set' : 'small b-gear', textContent: '⚙',
            title: `Section settings${set.length ? `: ${set.join(', ')}` : ''}`, ariaLabel: 'Section settings',
        });
        gear.setAttribute('aria-expanded', String(!row.hidden));
        gear.setAttribute('aria-controls', row.id);
        gear.addEventListener('click', () => {
            row.hidden = !row.hidden;
            gear.setAttribute('aria-expanded', String(!row.hidden));
            if (row.hidden) {
                optionsShown.delete(si);
            } else {
                optionsShown.add(si);
            }
        });
        return { order, gear, row };
    }

    function sectionView(section, si, inherited) {
        const blocks = Array.isArray(section?.blocks) ? section.blocks : [];
        const head = el('div', { className: 'b-section__head' });
        const handle = el('span', { className: 'b-handle', title: 'Drag to move this section', textContent: '⋮⋮', hidden: !!ctx.readOnly });
        const title = el('input', {
            className: 'b-title',
            readOnly: !!ctx.readOnly,
            value: section?.title ?? '',
            placeholder: '(no heading)',
            title: 'Section heading',
        });
        title.addEventListener('change', () => change(data => {
            const s = sectionsOf(data)[si];
            const value = title.value.trim();
            if (value) {
                s.title = value;
            } else {
                delete s.title;
            }
        }));
        title.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                title.blur();
            }
        });

        const removeSection = () => {
            if (blocks.length && !confirm(`Remove "${section?.title || 'this section'}" and its ${blocks.length} block(s) from the page?`)) {
                return;
            }
            optionsShown.clear();
            change(data => sectionsOf(data).splice(si, 1));
        };
        const sectionMenu = (anchor, event) => showMenu(anchor, [
            [{ label: 'Edit in Raw', run: () => ctx.showInText(locate(ctx.getText(), si)) }],
        ], event);
        const more = menuButton('Section actions', sectionMenu);
        head.addEventListener('contextmenu', e => {
            if (e.target.closest('input, select')) {
                return;
            }
            e.preventDefault();
            sectionMenu(more, e);
        });

        const options = sectionSettings(section, si, inherited);
        head.append(handle, title, options.order, options.gear, more,
            ctx.readOnly ? null : el('button', { className: 'small', textContent: '×', title: 'Remove this section', onclick: removeSection }));

        const list = el('ol', { className: 'b-blocks' });
        blocks.forEach((entry, bi) => list.append(blockView(entry, si, bi)));
        const empty = el('div', { className: 'b-empty', textContent: ctx.readOnly ? 'No blocks' : 'Drag blocks here from the list on the left' });

        // Blocks can be dropped anywhere on the section.
        const item = el('li', { className: 'b-section' }, head, options.row,
            section?.remarks ? el('div', { className: 'b-remarks', textContent: section.remarks }) : null,
            list, blocks.length ? null : empty);
        const acceptsBlock = e => !ctx.readOnly && (drag?.kind === 'block' || (!drag && e.dataTransfer.types.includes(DRAG_BLOCK)));
        item.addEventListener('dragover', e => {
            if (!acceptsBlock(e)) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = drag ? 'move' : 'copy';
            const rows = [...list.children].filter(c => c !== marker);
            showMarker(list, rows, dropIndex(rows, e.clientY));
        });
        item.addEventListener('drop', e => {
            if (!acceptsBlock(e)) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            const rows = [...list.children].filter(c => c !== marker);
            const to = dropIndex(rows, e.clientY);
            marker.remove();
            if (drag?.kind === 'block') {
                const from = drag;
                drag = null;
                moveBlock(from.si, from.bi, si, to);
            } else {
                const id = e.dataTransfer.getData(DRAG_BLOCK);
                if (id) {
                    change(data => blocksOf(sectionsOf(data)[si]).splice(to, 0, { use: `[[${id}.icv]]` }));
                }
            }
        });
        draggableFrom(item, handle, () => ({ kind: 'section', si }));
        return item;
    }

    function moveBlock(fromSi, fromBi, toSi, toBi) {
        const sameSection = fromSi === toSi;
        if (sameSection && (toBi === fromBi || toBi === fromBi + 1)) {
            return;
        }
        const { data } = current();
        const sorted = data && orderOf(layered(ctx.inheritedOptions(data), sectionsOf(data)[toSi]?.options)[APP_KEY].sort) !== 'none';
        change(d => {
            const sections = sectionsOf(d);
            const [entry] = blocksOf(sections[fromSi]).splice(fromBi, 1);
            const target = blocksOf(sections[toSi]);
            target.splice(sameSection && fromBi < toBi ? toBi - 1 : toBi, 0, entry);
        }, sameSection && sorted
            ? 'This section is sorted, so the CV ignores this order for blocks the sort can tell apart. Set Order to “As arranged” to keep it.'
            : '');
    }

    function blockView(entry, si, bi) {
        const d = describeEntry(entry, ctx);
        const handle = el('span', { className: 'b-handle', title: 'Drag to move this block', textContent: '⋮⋮', hidden: !!ctx.readOnly });
        const remarks = isMapping(entry) && entry.remarks
            ? el('span', { className: 'b-note', title: String(entry.remarks), textContent: 'note' }) : null;
        const blockMenu = (anchor, event) => showMenu(anchor, [
            [
                d.id && !d.bad ? { label: 'Open block', run: () => ctx.openBlock(d.id) } : null,
                isWritable(entry) ? { label: 'Write bullets', title: 'This entry’s bullets, in the Write view', run: () => ctx.writeEntry(si, bi) } : null,
                isWritable(entry) ? { label: 'Edit fields', title: 'This entry’s fields, in the Fields view', run: () => ctx.formEntry(si, bi) } : null,
            ],
            [isExtractable(entry) && !d.bad && !ctx.readOnly ? {
                label: 'Make block…',
                title: d.id ? 'Save these overrides as a block of their own, which this entry then uses' : 'Save this block as a block of its own, which this entry then uses',
                run: () => ctx.extractBlock({ section: si, entry: bi, label: d.label, usedId: d.id ?? null }),
            } : null],
            [{ label: 'Edit in Raw', run: () => ctx.showInText(locate(ctx.getText(), si, bi)) }],
        ], event);
        const more = menuButton('Block actions', blockMenu);
        const badges = [d.badge, d.extra].filter(Boolean).join(' · ');
        const item = el('li', { className: `b-block${d.bad ? ' b-bad' : ''}` },
            handle,
            el('span', { className: 'b-label', title: d.id ?? '' }, d.label),
            el('span', { className: 'b-badge' }, badges, ...(remarks ? [' · ', remarks] : [])),
            el('span', { className: 'b-actions' },
                more,
                ctx.readOnly ? null : el('button', { className: 'small', textContent: '×', title: 'Remove from this page (the block itself is kept)', onclick: () => change(data => blocksOf(sectionsOf(data)[si]).splice(bi, 1)) })));
        item.addEventListener('contextmenu', e => {
            e.preventDefault();
            blockMenu(more, e);
        });
        draggableFrom(item, handle, () => ({ kind: 'block', si, bi }));
        return item;
    }

    function render() {
        const { data, error } = current();
        container.replaceChildren();
        if (error) {
            container.append(el('div', { className: 'b-error' },
                `The YAML cannot be read, so the Build view cannot show it: ${error}`, el('br'),
                el('button', { textContent: 'Fix it in the Raw view', onclick: () => ctx.showInText(-1) })));
            return;
        }
        if (data.sections !== undefined && !Array.isArray(data.sections)) {
            container.append(el('div', { className: 'b-error' }, '"sections" is not a list; fix it in the Raw view.'));
            return;
        }
        const sections = data.sections ?? [];
        const bar = ctx.readOnly
            ? el('div', { className: 'b-bar' }, el('span', { className: 'b-hint', textContent: 'Archived, so read-only. Unarchive it to change it.' }))
            : el('div', { className: 'b-bar' },
                ...BUILDER_ACTIONS.buttons(['undo'], undoTarget()),
                el('span', { className: hint ? 'b-hint b-hint--on' : 'b-hint', textContent: hint || 'Drag blocks from the left into a section; drag ⋮⋮ to reorder.' }));
        const list = el('ol', { className: 'b-sections' });
        const inherited = ctx.inheritedOptions(data);
        sections.forEach((s, si) => list.append(sectionView(s, si, inherited)));
        list.addEventListener('dragover', e => {
            if (ctx.readOnly || drag?.kind !== 'section') {
                return;
            }
            e.preventDefault();
            const rows = [...list.children].filter(c => c !== marker);
            showMarker(list, rows, dropIndex(rows, e.clientY));
        });
        list.addEventListener('drop', e => {
            if (drag?.kind !== 'section') {
                return;
            }
            e.preventDefault();
            const rows = [...list.children].filter(c => c !== marker);
            const to = dropIndex(rows, e.clientY);
            const from = drag.si;
            marker.remove();
            drag = null;
            if (to !== from && to !== from + 1) {
                // The rows shown are kept by index, which a move changes.
                optionsShown.clear();
                change(d => {
                    const all = sectionsOf(d);
                    const [s] = all.splice(from, 1);
                    all.splice(from < to ? to - 1 : to, 0, s);
                });
            }
        });
        const add = el('button', {
            className: 'b-add', textContent: '+ Section',
            onclick: () => {
                change(d => sectionsOf(d).push({ title: 'NEW SECTION', blocks: [] }));
                const inputs = container.querySelectorAll('.b-title');
                const last = inputs[inputs.length - 1];
                last?.focus();
                last?.select();
            },
        });
        container.append(bar, list, ctx.readOnly ? '' : add);
    }

    bindShortcuts(container, BUILDER_ACTIONS, e => undoTarget(e.target));
    container.addEventListener('dragleave', e => {
        if (!container.contains(e.relatedTarget)) {
            marker.remove();
        }
    });

    render();
    return { render };
}
