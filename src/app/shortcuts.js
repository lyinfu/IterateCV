// Keyboard shortcuts, as data: an action (see /actions.js) names its keys, such as
// "Mod+S" or "Alt+ArrowUp", and bindShortcuts runs it when they are pressed.
// Mod is ⌘ on a Mac and Ctrl elsewhere.

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const MODIFIERS = ['Mod', 'Ctrl', 'Alt', 'Shift'];
const MAC_SYMBOLS = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
const KEY_NAMES = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

/** "Mod+Shift+S" as {mods: Set, key: "S"}. */
export function parseKeys(keys) {
    const parts = keys.split('+');
    const key = parts.pop();
    const unknown = parts.filter(part => !MODIFIERS.includes(part));
    if (!key || unknown.length) {
        throw new Error(`Cannot read the keys "${keys}"`);
    }
    return { mods: new Set(parts), key };
}

/** The key an event names: letters and digits by where they are on the keyboard, whatever its layout. */
function eventKey(e) {
    const physical = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code ?? '');
    return physical ? physical[1] ?? physical[2] : e.key;
}

/** Whether `e` presses `keys`, with no other modifier held. */
export function matchesKeys(e, keys, { mac = IS_MAC } = {}) {
    const { mods, key } = parseKeys(keys);
    const held = {
        Mod: mac ? e.metaKey : e.ctrlKey,
        Ctrl: mac ? e.ctrlKey : false,
        Alt: e.altKey,
        Shift: e.shiftKey,
    };
    const otherHeld = mac ? false : e.metaKey;
    return !otherHeld && MODIFIERS.every(mod => !!held[mod] === mods.has(mod))
        && eventKey(e).toLowerCase() === key.toLowerCase();
}

/** How to show `keys` to the reader: "⌘S" on a Mac, "Ctrl+S" elsewhere. */
export function keysLabel(keys, { mac = IS_MAC } = {}) {
    const { mods, key } = parseKeys(keys);
    const name = KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
    const held = MODIFIERS.filter(mod => mods.has(mod));
    return mac
        ? held.map(mod => MAC_SYMBOLS[mod]).join('') + name
        : [...held.map(mod => (mod === 'Mod' ? 'Ctrl' : mod)), name].join('+');
}

/**
 * Runs the action of `registry` whose keys a keydown on `element` presses, for the target
 * `getTarget()` gives. One that does not apply lets the key through; one that cannot run now
 * still takes it, so the browser's own use of the keys (saving the page, say) does not happen.
 */
export function bindShortcuts(element, registry, getTarget = () => null) {
    element.addEventListener('keydown', e => {
        if (e.isComposing || e.defaultPrevented) {
            return;
        }
        const action = registry.withKeys().find(({ keys }) => matchesKeys(e, keys));
        if (!action) {
            return;
        }
        const [item] = registry.items([action.id], getTarget());
        if (!item) {
            return;
        }
        e.preventDefault();
        if (!item.disabled) {
            item.run();
        }
    });
}
