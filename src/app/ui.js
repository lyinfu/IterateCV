// The DOM and server helpers the app's modules share.

export const $ = sel => document.querySelector(sel);

/** An element with `props`, holding `children`; null, undefined and false are left out. */
export const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
    return node;
};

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
