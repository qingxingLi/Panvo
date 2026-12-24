'use strict';

/**
 * Keep Node 20's event loop alive while an async test awaits Promise chains
 * backed only by `.unref()`'d timeout timers (e.g. `withCmdTimeout`,
 * `capturePageSnapshot`, `captureAxSnapshot`, or stalled `new Promise(() => {})`
 * test doubles). Without an active ref'd handle, Node 20 `node --test` drains
 * the event loop early and marks the test and remaining tests in the file as
 * `cancelled`.
 */
async function withNodeKeepAlive(fn, intervalMs = 25) {
  const timer = setInterval(() => {}, Math.max(5, Number(intervalMs) || 25));
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

module.exports = {
  withNodeKeepAlive,
};
