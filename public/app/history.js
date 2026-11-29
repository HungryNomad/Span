// @ts-check
/**
 * Says in a few words what changed between two versions of a plan, for the
 * toast that follows every change (and offers to undo it). Each description
 * carries a key: changes with the same key in a row (one drag, one field
 * being typed into) are one step to undo.
 *
 * @module
 */
import { byId, fmt, hhmm, kidsOf, layout } from './model.js';

/** @typedef {import('./model.js').PlanDoc} PlanDoc */
/** @typedef {import('./model.js').Item} Item */
/** @typedef {{text: string, key: string}} Change */

/** Item fields that set when an item happens. */
const WHEN = new Set(['start', 'offset', 'len', 'at', 'after', 'minLen', 'maxLen', 'unit']);

/**
 * The fields of an item that differ between two versions.
 * @param {Item} a
 * @param {Item} b
 * @returns {string[]}
 */
function diffFields(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => JSON.stringify(/** @type {any} */ (a)[k]) !== JSON.stringify(/** @type {any} */ (b)[k])).sort();
}

/**
 * Names a list of items: "Hanoi", "Hanoi and Hue", "Hanoi and 2 more".
 * @param {Item[]} its
 * @returns {string}
 */
function names(its) {
  if (its.length === 1) return its[0].name;
  if (its.length === 2) return `${its[0].name} and ${its[1].name}`;
  return `${its[0].name} and ${its.length - 1} more`;
}

/**
 * When an item now happens, as text: "Jan 4 – 7" (nights end the morning
 * you leave), or the day and clock time for something that happens at an hour.
 * @param {PlanDoc} doc
 * @param {Item} it
 * @returns {string}
 */
function whenText(doc, it) {
  const p = layout(doc).get(it.id);
  if (!p) return '';
  if (it.unit === 'hour') return `${fmt(p.start)} ${hhmm((p.start % 1) * 24)}`;
  const a = Math.floor(p.start), b = it.unit === 'night' ? Math.round(p.end) : Math.round(p.end) - 1;
  return b > a ? `${fmt(a)} – ${fmt(b)}` : fmt(a);
}

/**
 * Drops items whose parent is also in the list, so a change to a group and
 * its options names the group.
 * @param {PlanDoc} doc
 * @param {Item[]} its
 * @returns {Item[]}
 */
function tops(doc, its) {
  const ids = new Set(its.map((it) => it.id));
  return its.filter((it) => {
    for (let p = byId(doc, it.parent); p; p = byId(doc, p.parent)) if (ids.has(p.id)) return false;
    return true;
  });
}

/**
 * Describes what changed from `before` to `after`, or null when nothing did.
 * @param {PlanDoc} before
 * @param {PlanDoc} after
 * @returns {Change | null}
 * @example
 * describeChange(doc, edited) // {text: 'Jasmine 59 now Jan 4 – 7', key: 'when:jas'}
 */
export function describeChange(before, after) {
  const was = new Map(before.items.map((it) => [it.id, it]));
  const now = new Map(after.items.map((it) => [it.id, it]));
  const added = after.items.filter((it) => !was.has(it.id));
  const removed = before.items.filter((it) => !now.has(it.id));

  if (added.length) {
    const top = tops(after, added);
    return { text: `Added ${names(top)}${added.length > top.length ? ` (${added.length} items)` : ''}`, key: `add:${added.map((it) => it.id).join()}` };
  }
  if (removed.length) {
    const top = tops(before, removed), inside = removed.length - top.length;
    return { text: `Deleted ${names(top)}${inside ? ` and ${inside} inside` : ''}`, key: `del:${removed.map((it) => it.id).join()}` };
  }

  /** @type {{it: Item, fields: string[]}[]} */
  const changed = [];
  for (const it of after.items) {
    const old = /** @type {Item} */ (was.get(it.id)), fields = diffFields(old, it);
    if (fields.length) changed.push({ it, fields });
  }
  if (changed.length) {
    const fields = [...new Set(changed.flatMap((c) => c.fields))].sort();
    const ids = changed.map((c) => c.it.id).join();
    const top = tops(after, changed.map((c) => c.it)), key = `${fields.join('+')}:${ids}`;
    const only = (/** @type {string} */ f) => fields.length === 1 && fields[0] === f;
    if (fields.every((f) => WHEN.has(f))) {
      // Every option of one either/or group stretched together: that's the group's dates changing.
      const g = byId(after, top[0].parent);
      const one = top.length > 1 && g?.kind === 'group' && top.every((it) => it.parent === g.id) ? [g] : top;
      const when = one.length === 1 ? whenText(after, one[0]) : '';
      if (when) return { text: `${one[0].name} now ${when}`, key: `when:${ids}` };
      return { text: `Changed dates of ${names(top)}`, key: `when:${ids}` };
    }
    if (only('name') && changed.length === 1) return { text: `Renamed ${was.get(changed[0].it.id)?.name} to ${changed[0].it.name}`, key };
    if (only('committed') && changed.length === 1) {
      const it = changed[0].it;
      return { text: it.committed ? `${it.name} is no longer optional` : `${it.name} is optional`, key };
    }
    if (only('images')) {
      const it = changed[0].it, more = it.images.length > (was.get(it.id)?.images.length ?? 0);
      return { text: `${more ? 'Added a picture to' : 'Removed a picture from'} ${it.name}`, key };
    }
    if (only('links')) {
      const it = changed[0].it, more = it.links.length > (was.get(it.id)?.links.length ?? 0);
      return { text: `${more ? 'Added a link to' : 'Removed a link from'} ${it.name}`, key };
    }
    if (only('costs')) return { text: `Changed the price of ${names(top)}`, key };
    return { text: `Updated ${names(top)}`, key };
  }

  // Same items with the same fields: the order changed (a new pick, or a new rank).
  const order = (/** @type {PlanDoc} */ d) => new Map(d.items.map((it) => [it.parent ?? '', kidsOf(d, it.parent).map((k) => k.id).join()]));
  const ob = order(before), oa = order(after);
  for (const [parent, ids] of oa) {
    if (ob.get(parent) === ids) continue;
    const group = byId(after, parent), first = kidsOf(after, parent || undefined)[0];
    const old = kidsOf(before, parent || undefined)[0];
    if (group?.kind === 'group' && first && first.id !== old?.id) return { text: `Picked ${first.name}`, key: `rank:${parent}` };
    return { text: `Reordered ${group ? `the inside of ${group.name}` : 'the plan'}`, key: `rank:${parent}` };
  }

  if (before.people !== after.people) return { text: `Now ${after.people} ${after.people === 1 ? 'person' : 'people'}`, key: 'people' };
  if (JSON.stringify(before.routes) !== JSON.stringify(after.routes)) return { text: 'Updated fares', key: 'routes' };
  if (JSON.stringify(before) !== JSON.stringify(after)) return { text: 'Updated the plan', key: 'plan' };
  return null;
}
