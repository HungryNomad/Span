import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/app/model.js';
import * as T from '../public/app/trip.js';
import { describeChange } from '../public/app/history.js';

test('no change, no toast', () => {
  const doc = T.decidingSample();
  assert.equal(describeChange(doc, structuredClone(doc)), null);
});

test('dragging a stay edge says the new dates, with one key for the whole drag', () => {
  const doc = T.decidingSample(), before = structuredClone(doc);
  const p = M.layout(doc).get('tw-tpe');
  M.setEdge(doc, 'tw-tpe', 'end', p.end + 1);
  const a = describeChange(before, doc);
  assert.match(a.text, /^.+ now \w{3} \d+ – \w{3} \d+$/);
  M.setEdge(doc, 'tw-tpe', 'end', p.end + 2);
  assert.equal(describeChange(before, doc).key, a.key);
});

test('deleting an item names it and what was inside', () => {
  const doc = T.decidingSample(), before = structuredClone(doc);
  const kids = M.kidsOf(doc, 'tw').length;
  M.removeItem(doc, 'tw');
  const c = describeChange(before, doc);
  assert.ok(c.text.startsWith('Deleted '));
  if (kids) assert.match(c.text, /inside$/);
});

test('making an option the pick says so', () => {
  const doc = T.decidingSample(), before = structuredClone(doc), fork = T.forkOf(doc);
  const second = M.kidsOf(doc, fork.id)[1];
  M.setRank(doc, second.id, 0);
  assert.equal(describeChange(before, doc).text, `Picked ${second.name}`);
});

test('renaming and headcount', () => {
  const doc = T.decidingSample(), before = structuredClone(doc), it = doc.items[0];
  const old = it.name;
  it.name = 'New name';
  assert.equal(describeChange(before, doc).text, `Renamed ${old} to New name`);
  const b2 = structuredClone(doc);
  doc.people = 3;
  assert.equal(describeChange(b2, doc).text, 'Now 3 people');
});
