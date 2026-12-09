// Copyright (c) 2026-2027, Gilad Bracha. All rights reserved. Use of this source
// code is governed by a BSD-style license that can be found in the LICENSE file.
//
// The Worker side of replay.mjs's replayWorker: the first message
// ({id, wasm, log}) starts a replayer and answers the log's index; each
// later one ({id, position, from}) answers the moment there (its bytes,
// transferred), or ({id, stop: rule}) where that rule stops (replay.mjs's
// stop), or {id, error}.

import { replayer } from './replay.mjs';

let session = null;

self.onmessage = async ({ data }) => {
  try {
    if (data.stop !== undefined) {
      const stopped = session.stop(data.stop);
      self.postMessage({ id: data.id, value: stopped }, stopped.image ? [stopped.image.buffer] : []);
    } else if (data.position === undefined) {
      session = await replayer(data.wasm, data.log);
      self.postMessage({ id: data.id, value: session.index });
    } else {
      const bytes = session.moment(data.position, data.from);
      self.postMessage({ id: data.id, value: bytes }, [bytes.buffer]);
    }
  } catch (e) {
    self.postMessage({ id: data.id, error: e.message });
  }
};
