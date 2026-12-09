// Copyright (c) 2026-2027, Gilad Bracha. All rights reserved. Use of this source
// code is governed by a BSD-style license that can be found in the LICENSE file.
//
// Time travel, tier 1 (newspeak's EURASIA_TIME_TRAVEL_DESIGN_2026-11-30.md,
// section 6): a recorded session's moments, and any of them as a checkpoint
// that a page restores to go on live from there.
//
// The replay runs in a VM instance of its own, which never calls a host: a
// replay answers every input from the log. Its imports are stubs that
// throw, so a replay that reached for the host would fail loudly rather
// than act. `replayer` runs it on this thread (Node, tests); `replayWorker`
// runs it in a Worker (replay-worker.mjs), so that a long replay does not
// stall the page.

// One line of the index (`Log::index_lines`):
// {position, kind: 'event' | 'checkpoint' | 'end', number, label}.
export function parseIndex(text) {
  return text.split('\n').filter((line) => line !== '').map((line) => {
    const [position, what, label = ''] = line.split('\t');
    const [kind, number] = what.split(' ');
    return { position: Number(position), kind, number: number === undefined ? null : Number(number), label };
  });
}

// Imports that throw: the replay VM must not reach a host.
function stubImports(module) {
  const imports = {};
  for (const { module: name, name: field, kind } of WebAssembly.Module.imports(module)) {
    if (kind !== 'function') throw new Error(`eurasia: the replay VM cannot supply the import ${name}.${field} (${kind})`);
    imports[name] ??= {};
    imports[name][field] = () => { throw new Error(`eurasia: a replay called the host (${field})`); };
  }
  return imports;
}

// A replayer of `log` (bytes) on the VM in `wasm` (bytes or a compiled
// module): {index, moment(position, from)}. `index` is the log's moments
// (parseIndex); `moment` answers the checkpoint at a position, replayed
// from checkpoint `from` (by default the last one before it), or throws
// with the reason (a divergence, a position that is no moment).
export async function replayer(wasm, log) {
  const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  const instance = await WebAssembly.instantiate(module, stubImports(module));
  const vm = instance.exports;
  const decoder = new TextDecoder();
  // The memory may grow during a call: a view is taken after it.
  const bufferBytes = (n) => new Uint8Array(vm.memory.buffer, vm.eurasia_buffer_address(), n);
  const answer = (n) => {
    if (n < 0) throw new Error(decoder.decode(bufferBytes(vm.eurasia_buffer_length())));
    return bufferBytes(n).slice();
  };
  const at = vm.eurasia_buffer(log.length);
  new Uint8Array(vm.memory.buffer, at, log.length).set(log);
  const index = parseIndex(decoder.decode(answer(vm.eurasia_timeline())));
  return {
    index,
    moment: (position, from = -1) => answer(vm.eurasia_moment(position, from)),
    // Time travel, tier 2: replays from the log's first checkpoint until
    // the rule stops it: the `hit`th send of `selector` (from 1), the last
    // one before allocation count `lastBefore` (reverse-continue), or the
    // first safepoint at allocation count `atAllocation`. Answers {image,
    // allocation, position, hits, hit}: image is the moment (null when the
    // log ended first), hit the number of the send stopped at. Throws on a
    // divergence.
    stop: ({ selector = '', hit = 1, lastBefore = -1, atAllocation = -1 } = {}) => {
      const text = new TextEncoder().encode(selector);
      const to = vm.eurasia_buffer(text.length);
      new Uint8Array(vm.memory.buffer, to, text.length).set(text);
      const n = vm.eurasia_stop(hit, lastBefore, atAllocation);
      const [allocation, position, hits, at] = [0, 1, 2, 3].map((i) => vm.eurasia_stop_info(i));
      const info = { allocation, position, hits, hit: at };
      if (n === -2) return { image: null, ...info, why: decoder.decode(bufferBytes(vm.eurasia_buffer_length())) };
      return { image: answer(n), ...info };
    },
  };
}

// As `replayer`, in a Worker: `moment` answers a promise.
export function replayWorker(wasm, log) {
  const worker = new Worker(new URL('./replay-worker.mjs', import.meta.url), { type: 'module' });
  let next = 0;
  const pending = new Map();
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id);
    pending.delete(data.id);
    if (data.error !== undefined) p.reject(new Error(data.error));
    else p.resolve(data.value);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message));
    pending.clear();
  };
  const ask = (message, transfer = []) => new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...message }, transfer);
  });
  const started = ask({ wasm, log });
  return started.then((index) => ({
    index,
    moment: (position, from = -1) => ask({ position, from }),
    stop: (rule) => ask({ stop: rule }),
    close: () => worker.terminate(),
  }));
}
