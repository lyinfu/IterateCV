// The text editor, for source text such as the Raw view's YAML. The app reaches it only
// through what mountTextEditor returns, so the plain textarea behind it could give way
// to an editor that highlights syntax.
import { el } from '/ui.js';

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
const INDENT = '  ';

/** Tab indents; Escape then Tab moves the focus on instead, the way out for the keyboard. */
function indentOnTab(area) {
    let escaped = false;
    area.addEventListener('keydown', e => {
        if (MODIFIER_KEYS.has(e.key)) {
            return;
        }
        const tabOut = escaped && e.key === 'Tab';
        escaped = e.key === 'Escape';
        if (e.key === 'Tab' && !tabOut) {
            e.preventDefault();
            area.setRangeText(INDENT, area.selectionStart, area.selectionEnd, 'end');
            area.dispatchEvent(new Event('input'));
        }
    });
}

export function mountTextEditor(container, { text, readOnly = false, onChange = () => {} }) {
    const area = el('textarea', { spellcheck: false, value: text, readOnly });
    // Writing checkers such as Harper and Grammarly ignore spellcheck on a textarea, but skip one marked like this.
    area.dataset.enableGrammarly = 'false';
    area.addEventListener('input', () => onChange(area.value));
    indentOnTab(area);
    container.append(area);

    return {
        getText: () => area.value,
        /** Replaces the text as if typed, so onChange hears of it. */
        setText(next) {
            area.value = next;
            area.dispatchEvent(new Event('input'));
        },
        focus: () => area.focus(),
        /** Selects line `line` (0-based) and scrolls it into the upper third. */
        selectLine(line) {
            const lines = area.value.split('\n');
            const start = lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
            area.setSelectionRange(start, start + (lines[line]?.length ?? 0));
            const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 18;
            area.scrollTop = Math.max(0, line * lineHeight - area.clientHeight / 3);
        },
        /** Where the caret is while the editor has the focus, else null. */
        caret: () => (document.activeElement === area
            ? { start: area.selectionStart, end: area.selectionEnd, scrollTop: area.scrollTop }
            : null),
        restoreCaret({ start, end, scrollTop }) {
            if (area.hidden || area.readOnly) {
                return;
            }
            area.focus();
            area.setSelectionRange(start, end);
            area.scrollTop = scrollTop;
        },
    };
}
