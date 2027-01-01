// The DOM and server helpers the app's modules share.

export const $ = sel => document.querySelector(sel);

/** An element with `props`, holding `children`; null, undefined and false are left out. */
export const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
    return node;
};

/**
 * Marks a control that cannot be used now: it stays focusable, and its reason is read out with
 * it, not only shown as its tooltip, which screen readers do not reliably read.
 */
export function markUnavailable(control, reason) {
    control.setAttribute('aria-disabled', 'true');
    if (!reason) {
        return;
    }
    const note = el('span', { id: `unavailable-${crypto.randomUUID()}`, textContent: reason, hidden: true });
    control.append(note);
    control.setAttribute('aria-describedby', note.id);
}

// How long a spoken message waits after the region is cleared, so the same words are read again.
const ANNOUNCE_DELAY = 100;

/** Reads `text` out to screen readers, politely, in app.html's status region for them. */
export function announce(text) {
    const region = $('#announcer');
    if (!region || !text) {
        return;
    }
    region.textContent = '';
    setTimeout(() => { region.textContent = text; }, ANNOUNCE_DELAY);
}

export async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(path, {
        method,
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(data.error || res.statusText);
        err.status = res.status; err.details = data.details;
        throw err;
    }
    return data;
}

export function banner(text, { error = false, actions = [] } = {}) {
    const b = $('#banner');
    b.replaceChildren();
    b.classList.toggle('err', error);
    if (!text) return;
    b.append(el('span', { textContent: text }), ...actions.map(([label, fn]) => el('button', { textContent: label, onclick: fn })));
}
