// Actions, declared once: what each does and when it applies. Where one shows is the
// choice of each place that lists actions (the toolbar, a menu), which names them by id.
//
// An action is {id, label, title, run(target), when?(target), unavailable?(target), keys?}:
// `when` false leaves it out; `unavailable` says why it cannot run now, and it is shown
// disabled with that reason as its title. `label` and `title` may be functions of the target.
// `keys` is its shortcut, such as "Mod+S" (see /shortcuts.js).
import { el, markUnavailable } from '/ui.js';
import { keysLabel } from '/shortcuts.js';

const textOf = (value, target) => (typeof value === 'function' ? value(target) : value);

export function actionRegistry(actions) {
    const byId = new Map(actions.map(action => [action.id, action]));

    /** The actions `ids` names that apply to `target`, as menu items ({label, title, disabled, keys, run}). */
    function items(ids, target) {
        return ids.flatMap(id => {
            const action = byId.get(id);
            if (!action) {
                throw new Error(`No action "${id}"`);
            }
            if (action.when && !action.when(target)) {
                return [];
            }
            const reason = action.unavailable?.(target) || '';
            return [{
                id,
                label: textOf(action.label, target),
                title: reason || textOf(action.title, target),
                disabled: !!reason,
                keys: action.keys ?? null,
                run: () => action.run(target),
            }];
        });
    }

    /** The same, as buttons: one that cannot run stays focusable, and says why (see markUnavailable); one that can names its keys. */
    function buttons(ids, target) {
        return items(ids, target).map(({ label, title, disabled, keys, run }) => {
            const shownTitle = keys && !disabled ? `${title} (${keysLabel(keys)})` : title;
            const button = el('button', { textContent: label, title: shownTitle, onclick: () => { if (!disabled) run(); } });
            if (disabled) {
                markUnavailable(button, title);
            }
            return button;
        });
    }

    const withKeys = () => actions.filter(action => action.keys).map(({ id, keys }) => ({ id, keys }));
    const keysOf = id => byId.get(id)?.keys ?? null;
    return { items, buttons, withKeys, keysOf, ids: () => [...byId.keys()] };
}
