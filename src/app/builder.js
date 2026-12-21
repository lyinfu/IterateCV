// The page builder: a structured view of a page's sections and blocks, as an
// alternative to editing its YAML. It works on the editor's text: every
// change parses the text, edits the data, and writes YAML back with the same
// settings as the server, so Save, Revert and the preview work as for typing.
// Fields are edited in the text view; "Text" buttons jump there.
import * as yaml from '/vendor/js-yaml.mjs';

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
    if (!m) {
        return null;
    }
    const name = m[1].trim().split('/').pop();
    return name.replace(/\.yml\.md$/, '').replace(/\.yml$/, '').replace(/\.md$/, '') || null;
}

export const DRAG_TYPES = { block: DRAG_BLOCK };

// ---------- finding a section or block in the text

const indentOf = line => line.length - line.trimStart().length;
const isBlank = line => !line.trim() || line.trimStart().startsWith('#');

/**
 * The items of a block-style sequence that is the value of a key at
 * `keyIndent`, starting after line `from`: [{start, end}] line ranges.
 * Empty when the value is not a block sequence (e.g. written as [ ... ]).
 */
function sequenceItems(lines, from, to, keyIndent) {
    const items = [];
    let itemIndent = null;
    let i = from;
    for (; i < to; i++) {
        const line = lines[i];
        if (isBlank(line)) {
            continue;
        }
        const indent = indentOf(line);
        const isItem = /^-(\s|$)/.test(line.trimStart());
        if (itemIndent === null) {
            if (!isItem || indent < keyIndent) {
                return [];
            }
            itemIndent = indent;
        }
        if (indent < itemIndent || (indent === itemIndent && !isItem)) {
            break;
        }
        if (indent === itemIndent) {
            if (items.length) {
                items[items.length - 1].end = i;
            }
            items.push({ start: i, end: to });
        }
    }
    if (items.length) {
        items[items.length - 1].end = i;
    }
    return items;
}

/** The line where `sections[si]` starts, or its `blocks[bi]` if given; -1 when it cannot be found. */
export function locate(text, si, bi) {
    const lines = text.split('\n');
    const top = lines.findIndex(l => /^sections\s*:\s*(#.*)?$/.test(l));
    if (top < 0) {
        return -1;
    }
    const section = sequenceItems(lines, top + 1, lines.length, 0)[si];
    if (!section) {
        return -1;
    }
    if (bi === undefined) {
        return section.start;
    }
    for (let i = section.start; i < section.end; i++) {
        const m = /^(\s*)(-\s+)?blocks\s*:\s*(#.*)?$/.exec(lines[i]);
        if (m) {
            const keyIndent = m[1].length + (m[2]?.length ?? 0);
            return sequenceItems(lines, i + 1, section.end, keyIndent)[bi]?.start ?? -1;
        }
    }
    return -1;
}

// ---------- the view

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) {
        if (c !== null && c !== undefined && c !== false) {
            node.append(c);
        }
    }
    return node;
};

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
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

/** Section order as the select shows it: date, oldest, none, or custom (a rule written in the page). */
function orderOf(options) {
    const sort = options?.sort;
    if (sort === undefined || sort === null || sort === true || sort === 'date') {
        return 'date';
    }
    if (sort === false || sort === 'none') {
        return 'none';
    }
    return sort === 'oldest' ? 'oldest' : 'custom';
}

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
 *   openBlock(id)              opens a block record
 *   showInText(line)           switches to the text view at a line (-1: just switch)
 */
export function mountBuilder(container, ctx) {
    const history = [];
    let drag = null; // {kind: 'section', si} | {kind: 'block', si, bi}
    let hint = '';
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
        if (!data) {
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

    function describe(entry) {
        if (!isMapping(entry)) {
            return { label: short(JSON.stringify(entry)), badge: 'not a block', bad: true };
        }
        if ('raw' in entry) {
            return { label: short(plain(entry.raw)) || '(empty)', badge: 'Markdown' };
        }
        if (entry.use !== undefined) {
            const id = parseLink(entry.use);
            const info = id ? ctx.blockInfo(id) : null;
            const overrides = ['meta', 'content', 'type'].filter(k => k in entry);
            return {
                id,
                label: info?.title || id || String(entry.use),
                badge: info ? ctx.typeName(info.type) : 'missing',
                bad: !info,
                extra: overrides.length ? `overrides ${overrides.join(', ')}` : '',
            };
        }
        return {
            label: plain(entry.meta?.FormalName ?? entry.title ?? firstContent(entry.content)) || '(untitled)',
            badge: `${ctx.typeName(entry.type) || 'no type'} · in this page`,
            bad: !entry.type,
        };
    }

    // Drag starts only from a handle, so text in inputs can still be selected.
    function draggableFrom(item, handle, start) {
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

    function sectionView(section, si) {
        const blocks = Array.isArray(section?.blocks) ? section.blocks : [];
        const head = el('div', { className: 'b-section__head' });
        const handle = el('span', { className: 'b-handle', title: 'Drag to move this section', textContent: '⋮⋮' });
        const title = el('input', {
            className: 'b-title',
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

        const order = el('select', { className: 'b-order', title: 'How blocks in this section are ordered in the CV' },
            el('option', { value: 'date', textContent: 'Newest first' }),
            el('option', { value: 'oldest', textContent: 'Oldest first' }),
            el('option', { value: 'none', textContent: 'As arranged' }));
        const currentOrder = orderOf(section?.options);
        if (currentOrder === 'custom') {
            // Written in the text editor; kept as it is unless another order is picked.
            order.append(el('option', { value: 'custom', textContent: `By ${describeSort(section.options.sort)}` }));
        }
        order.value = currentOrder;
        order.addEventListener('change', () => change(data => {
            const s = sectionsOf(data)[si];
            if (order.value === 'custom') {
                return;
            }
            s.options = isMapping(s.options) ? s.options : {};
            if (order.value === 'date') {
                delete s.options.sort;
            } else {
                s.options.sort = order.value === 'none' ? false : order.value;
            }
            if (!Object.keys(s.options).length) {
                delete s.options;
            }
        }));

        head.append(handle, title, el('label', { className: 'b-order-label' }, 'Order ', order),
            el('button', { className: 'small', textContent: 'Text', title: 'Edit this section in the text view', onclick: () => ctx.showInText(locate(ctx.getText(), si)) }),
            el('button', {
                className: 'small', textContent: '×', title: 'Remove this section',
                onclick: () => {
                    if (blocks.length && !confirm(`Remove "${section?.title || 'this section'}" and its ${blocks.length} block(s) from the page?`)) {
                        return;
                    }
                    change(data => sectionsOf(data).splice(si, 1));
                },
            }));

        const list = el('ol', { className: 'b-blocks' });
        blocks.forEach((entry, bi) => list.append(blockView(entry, si, bi)));
        const empty = el('div', { className: 'b-empty', textContent: 'Drag blocks here from the list on the left' });

        // Blocks can be dropped anywhere on the section.
        const item = el('li', { className: 'b-section' }, head,
            section?.remarks ? el('div', { className: 'b-remarks', textContent: section.remarks }) : null,
            list, blocks.length ? null : empty);
        const acceptsBlock = e => drag?.kind === 'block' || (!drag && e.dataTransfer.types.includes(DRAG_BLOCK));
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
                    change(data => blocksOf(sectionsOf(data)[si]).splice(to, 0, { use: `[[${id}.yml]]` }));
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
        const sorted = data && orderOf(sectionsOf(data)[toSi]?.options) !== 'none';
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
        const d = describe(entry);
        const handle = el('span', { className: 'b-handle', title: 'Drag to move this block', textContent: '⋮⋮' });
        const remarks = isMapping(entry) && entry.remarks
            ? el('span', { className: 'b-note', title: String(entry.remarks), textContent: 'note' }) : null;
        const item = el('li', { className: `b-block${d.bad ? ' b-bad' : ''}` },
            handle,
            el('span', { className: 'b-label', title: d.id ?? '' }, d.label),
            el('span', { className: 'b-badge', textContent: d.badge }),
            d.extra ? el('span', { className: 'b-badge b-badge--muted', textContent: d.extra }) : null,
            remarks,
            el('span', { className: 'b-actions' },
                d.id && !d.bad ? el('button', { className: 'small', textContent: 'Open', title: 'Open this block', onclick: () => ctx.openBlock(d.id) }) : null,
                el('button', { className: 'small', textContent: 'Text', title: 'Edit this entry in the text view', onclick: () => ctx.showInText(locate(ctx.getText(), si, bi)) }),
                el('button', { className: 'small', textContent: '×', title: 'Remove from this page (the block itself is kept)', onclick: () => change(data => blocksOf(sectionsOf(data)[si]).splice(bi, 1)) })));
        draggableFrom(item, handle, () => ({ kind: 'block', si, bi }));
        return item;
    }

    function render() {
        const { data, error } = current();
        container.replaceChildren();
        if (error) {
            container.append(el('div', { className: 'b-error' },
                `The YAML cannot be read, so the builder cannot show it: ${error}`, el('br'),
                el('button', { textContent: 'Fix it in the text view', onclick: () => ctx.showInText(-1) })));
            return;
        }
        if (data.sections !== undefined && !Array.isArray(data.sections)) {
            container.append(el('div', { className: 'b-error' }, '"sections" is not a list; fix it in the text view.'));
            return;
        }
        const sections = data.sections ?? [];
        const bar = el('div', { className: 'b-bar' },
            el('button', { textContent: 'Undo', disabled: !history.length, onclick: undo, title: 'Undo the last builder change' }),
            el('span', { className: hint ? 'b-hint b-hint--on' : 'b-hint', textContent: hint || 'Drag blocks from the left into a section; drag ⋮⋮ to reorder.' }));
        const list = el('ol', { className: 'b-sections' });
        sections.forEach((s, si) => list.append(sectionView(s, si)));
        list.addEventListener('dragover', e => {
            if (drag?.kind !== 'section') {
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
        container.append(bar, list, add);
    }

    container.addEventListener('keydown', e => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey && e.target.tagName !== 'INPUT') {
            e.preventDefault();
            undo();
        }
    });
    container.addEventListener('dragleave', e => {
        if (!container.contains(e.relatedTarget)) {
            marker.remove();
        }
    });

    render();
    return { render };
}
