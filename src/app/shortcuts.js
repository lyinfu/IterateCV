// Keyboard shortcuts, as data: an action (see /actions.js) names its keys, such as
// "Mod+S", "Alt+ArrowUp" or ",", and bindShortcuts runs it when they are pressed.
// Mod is ⌘ on a Mac and Ctrl elsewhere. A key is what it types (so on AZERTY, "," is the key
// that types a comma), and where it is on the keyboard only when it types no plain letter:
// in Cyrillic, say, or with ⌥ on a Mac. Punctuation is matched as input methods type it too,
// and with or without Shift, which some layouts need to type it.

import { announce } from '/ui.js';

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

// Full-width punctuation, and the ideographic marks of Chinese and Japanese, as the keys they are typed with.
const TYPED_AS = { '，': ',', '、': ',', '．': '.', '。': '.' };
// While an input method composes, the key is "Process", and only the physical key tells which it was.
const COMPOSED_KEYS = { Comma: ',', Period: '.' };

const isPunctuation = key => key.length === 1 && !/[a-z0-9]/i.test(key);

const isPlainKey = key => key.length > 1 ? key !== 'Dead' : /^[\x21-\x7e]$/.test(key);

/** The key an event names. */
function eventKey(e) {
    if (e.key === 'Process') {
        return COMPOSED_KEYS[e.code] ?? e.key;
    }
    const typed = TYPED_AS[e.key] ?? e.key;
    if (isPlainKey(typed)) {
        return typed;
    }
    const physical = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code ?? '');
    return physical ? physical[1] ?? physical[2] : typed;
}

/** Whether `e` presses `keys`, with no other modifier held (Shift aside, for punctuation). */
export function matchesKeys(e, keys, { mac = IS_MAC } = {}) {
    const { mods, key } = parseKeys(keys);
    const held = {
        Mod: mac ? e.metaKey : e.ctrlKey,
        Ctrl: mac ? e.ctrlKey : false,
        Alt: e.altKey,
        Shift: e.shiftKey,
    };
    const otherHeld = mac ? false : e.metaKey;
    const compared = isPunctuation(key) ? MODIFIERS.filter(mod => mod !== 'Shift') : MODIFIERS;
    return !otherHeld && compared.every(mod => !!held[mod] === mods.has(mod))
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
 * `getTarget(event)` gives. One that does not apply lets the key through; one that cannot run now
 * still takes it, so the browser's own use of the keys (saving the page, say) does not happen, and
 * says why to screen readers, as nothing else shows it.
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
        const [item] = registry.items([action.id], getTarget(e));
        if (!item) {
            return;
        }
        e.preventDefault();
        if (item.disabled) {
            announce(item.title);
        } else {
            item.run();
        }
    });
}
