// Copyright (c) 2026-2027, Gilad Bracha. All rights reserved. Use of this source
// code is governed by a BSD-style license that can be found in the LICENSE file.
//
// The timeline of a recorded session (time travel, tier 1; newspeak's
// EURASIA_TIME_TRAVEL_DESIGN_2026-11-30.md, section 6): its top-level
// events and checkpoints, each event a moment the session can be opened at.
// Opening one replays the log to it (replay.mjs, in a Worker), keeps the
// moment in the origin private file system (directory eurasia-moments, the
// last few) and opens the IDE's page on it in a new tab (?moment=name),
// where it goes on live. ide.html shows its own session's timeline
// (Ctrl-Shift-T while recording); timeline.html shows a saved log's.

import { imageStore } from './images.mjs';

// How many moments the store keeps: opening one drops the oldest beyond.
const KEPT = 5;

// The store of opened moments.
export const moments = imageStore('eurasia-moments');

// Opens the moment at `position` of `replay` (replayWorker's) in a new tab
// of `page` (the IDE's page). Call it from the click itself: the tab is
// opened at once, while the click still allows it, and pointed at the
// moment once the replay has made it. Answers a promise, rejected with the
// reason when there is no moment (the tab is then closed).
export function openMoment(replay, position, page) {
  return opening(page, async () => {
    const bytes = await replay.moment(position);
    return { name: `at ${position}, ${new Date().toISOString()}`, bytes };
  });
}

// Time travel, tier 2 (the design's section 7): opens, in a new tab of
// `page`, the moment where `rule` stops (replay.mjs's stop), stopped: the
// IDE there hands the thread that was running to its debugger
// (?moment=name&stopped). Call it from the click. Answers a promise of the
// stop ({allocation, position, hits, hit}), rejected when there is none.
export function openStop(replay, rule, page) {
  let found = null;
  return opening(page, async () => {
    found = await replay.stop(rule);
    if (!found.image) throw new Error(found.why || 'the log ended before the stop');
    return { name: `${rule.selector || 'allocation'} #${found.hit}, ${new Date().toISOString()}`, bytes: found.image, stopped: true };
  }).then(() => found);
}

// Opens a tab at once (while the click allows it), makes the moment, keeps
// it, and points the tab at it; closes the tab if there is no moment.
function opening(page, make) {
  const tab = window.open('about:blank', '_blank');
  return (async () => {
    try {
      const { name, bytes, stopped } = await make();
      await moments.store(name, bytes);
      for (const old of (await moments.list()).slice(KEPT)) await moments.remove(old.name);
      const url = `${page}?moment=${encodeURIComponent(name)}${stopped ? '&stopped' : ''}`;
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (e) {
      tab?.close();
      throw e;
    }
  })();
}

// Shows `index` (replay.mjs's parseIndex) as a panel at the top of the page:
// each event can be opened (`open(position)`, from the click; a promise);
// the start cannot, being the image itself. With `stop` (rule => a promise
// of the stop, from the click: openStop), a form stops at the nth send of
// a selector, and Previous and Next step between its sends. `title` heads
// it. Answers a function that removes it, which its Close button also does
// (then `onClose`).
export function showTimeline(index, { title = 'Timeline', open, stop, onClose } = {}) {
  addStyle();
  document.getElementById('eurasia-timeline')?.remove();
  const panel = document.createElement('div');
  panel.id = 'eurasia-timeline';
  const heading = document.createElement('h1');
  heading.textContent = title;
  const status = document.createElement('p');
  status.className = 'status';
  const events = index.filter((m) => m.kind === 'event').length;
  const checkpoints = index.filter((m) => m.kind === 'checkpoint').length;
  status.textContent = `${events} events, ${checkpoints} checkpoints. Open a moment to go on from just before that event, in a new tab.`;
  const close = () => { panel.remove(); onClose?.(); };
  const closeButton = document.createElement('button');
  closeButton.textContent = 'Close';
  closeButton.onclick = close;
  const table = document.createElement('table');
  for (const m of index) {
    const row = table.insertRow();
    row.className = m.kind;
    row.insertCell().textContent = m.position;
    row.insertCell().textContent = m.kind === 'end' ? 'end' : `${m.kind} ${m.number}`;
    row.insertCell().textContent = m.label;
    const action = row.insertCell();
    const openable = (m.kind === 'event' && !m.label.startsWith('start')) || m.kind === 'end';
    if (!openable) continue;
    const button = document.createElement('button');
    button.textContent = 'Open';
    button.onclick = () => {
      button.disabled = true;
      status.textContent = `Replaying to ${m.position}…`;
      open(m.position).then(
        () => { status.textContent = `Opened the moment at ${m.position} in a new tab.`; },
        (e) => { status.textContent = `No moment at ${m.position}: ${e.message}`; },
      ).finally(() => { button.disabled = false; });
    };
    action.append(button);
  }
  const parts = [heading, status];
  if (stop) parts.push(stopForm(stop, status));
  panel.append(...parts, table, closeButton);
  document.body.prepend(panel);
  return close;
}

// The form that stops inside turns: send n of a selector, and the sends
// before and after the last stop.
function stopForm(stop, status) {
  const form = document.createElement('div');
  form.className = 'stop';
  const selector = document.createElement('input');
  selector.placeholder = 'selector, e.g. visit:';
  selector.size = 24;
  const hit = document.createElement('input');
  hit.type = 'number';
  hit.min = 1;
  hit.value = 1;
  hit.style.width = '5em';
  const go = document.createElement('button');
  go.textContent = 'Stop';
  const previous = document.createElement('button');
  previous.textContent = 'Previous send';
  const next = document.createElement('button');
  next.textContent = 'Next send';
  previous.disabled = next.disabled = true;
  let last = null;
  const run = (n) => {
    const s = selector.value.trim();
    if (s === '' || !(n >= 1)) {
      status.textContent = 'Give a selector and a send number from 1.';
      return;
    }
    for (const b of [go, previous, next]) b.disabled = true;
    status.textContent = `Replaying to send ${n} of ${s}…`;
    stop({ selector: s, hit: n }).then(
      (found) => {
        last = { selector: s, hit: found.hit };
        hit.value = found.hit;
        status.textContent = `Stopped at send ${found.hit} of ${s} (allocation ${found.allocation}, log position ${found.position}); its thread is in the debugger of the new tab.`;
      },
      (e) => { status.textContent = `No stop: ${e.message}`; },
    ).finally(() => {
      go.disabled = false;
      previous.disabled = !last || last.hit <= 1;
      next.disabled = !last;
    });
  };
  go.onclick = () => run(Number(hit.value));
  previous.onclick = () => run(last.hit - 1);
  next.onclick = () => run(last.hit + 1);
  form.append('Stop at send ', hit, ' of ', selector, ' ', go, ' ', previous, ' ', next);
  return form;
}

// The panel's look, once per page.
function addStyle() {
  if (document.getElementById('eurasia-timeline-style')) return;
  const style = document.createElement('style');
  style.id = 'eurasia-timeline-style';
  style.textContent = `
#eurasia-timeline { position: fixed; z-index: 10000; top: 2em; left: 50%; transform: translateX(-50%); width: min(48em, calc(100vw - 32px)); max-height: calc(100vh - 4em); overflow: auto; box-sizing: border-box; font: 14px system-ui, sans-serif; padding: 8px 16px 16px; background: #fff; color: #222; border-radius: 6px; box-shadow: 0 4px 24px rgba(0,0,0,.25); }
#eurasia-timeline h1 { font-size: 20px; font-weight: 600; }
#eurasia-timeline .status { color: #444; }
#eurasia-timeline table { border-collapse: collapse; width: 100%; margin: 1em 0; }
#eurasia-timeline td { padding: 4px 8px; border-top: 1px solid #ddd; vertical-align: top; }
#eurasia-timeline td:first-child { color: #666; text-align: right; font-variant-numeric: tabular-nums; }
#eurasia-timeline td:nth-child(3) { word-break: break-all; }
#eurasia-timeline tr.checkpoint td { color: #888; font-size: 12px; }
#eurasia-timeline td:last-child { white-space: nowrap; }
#eurasia-timeline button { font: inherit; padding: 3px 10px; cursor: pointer; }
#eurasia-timeline .stop { margin: 8px 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
#eurasia-timeline .stop input { font: inherit; padding: 2px 4px; }`;
  document.head.append(style);
}
