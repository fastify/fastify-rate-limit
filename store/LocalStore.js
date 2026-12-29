'use strict'

const { LruMap: Lru } = require('toad-cache')

function LocalStore (continueExceeding, exponentialBackoff, cache = 5000) {
  this.continueExceeding = continueExceeding
  this.exponentialBackoff = exponentialBackoff
  this.lru = new Lru(cache)
}

LocalStore.prototype.incr = function (ip, cb, timeWindow, max) {
  const nowInMs = Date.now()
  let current = this.lru.get(ip)

  if (!current) {
    // Item doesn't exist
    current = { current: 1, ttl: timeWindow, windowTtl: timeWindow, iterationStartMs: nowInMs }
  } else if (current.iterationStartMs + current.windowTtl <= nowInMs) {
    // Item has expired
    current.current = 1
    current.ttl = timeWindow
    current.windowTtl = timeWindow
    current.iterationStartMs = nowInMs
  } else {
    // Item is alive
    ++current.current

    // Reset TLL if max has been exceeded and `continueExceeding` is enabled
    if (this.continueExceeding && current.current > max) {
      current.ttl = timeWindow
      current.windowTtl = timeWindow
      current.iterationStartMs = nowInMs
    } else if (this.exponentialBackoff && current.current > max) {
      // Handle exponential backoff
      const backoffExponent = current.current - max - 1
      const ttl = timeWindow * (2 ** backoffExponent)
      current.ttl = Number.isSafeInteger(ttl) ? ttl : Number.MAX_SAFE_INTEGER
      current.windowTtl = current.ttl
      current.iterationStartMs = nowInMs
    } else {
      current.ttl = current.windowTtl - (nowInMs - current.iterationStartMs)
    }
  }

  this.lru.set(ip, current)
  cb(null, { current: current.current, ttl: current.ttl })
}

/**
 * Read the current rate-limit state for `ip` without mutating it.
 *
 * Stores expose `read` with the same argument contract as `incr`
 * (`ip, cb, timeWindow, max`) so the two are interchangeable; an
 * implementation may ignore the arguments it does not need (`max` here).
 *
 * `read` is a non-mutating snapshot: it never increments the counter, resets
 * the window, or advances the `continueExceeding`/`exponentialBackoff`/`ban`
 * side effects that `incr` applies. It mirrors `incr`'s window-expiry
 * detection, so a peek and a real request agree on whether the window is
 * still active.
 *
 * @param {string} ip
 * @param {(err: Error | null, res: { current: number, ttl: number }) => void} cb
 * @param {number} timeWindow
 * @param {number} [max]
 */
LocalStore.prototype.read = function (ip, cb, timeWindow, max) {
  const nowInMs = Date.now()
  const current = this.lru.get(ip)

  if (!current || current.iterationStartMs + current.windowTtl <= nowInMs) {
    // Item doesn't exist or has expired: report a clean state without mutating
    cb(null, { current: 0, ttl: 0 })
    return
  }

  // Item is alive: report the current state without mutating
  const ttl = current.windowTtl - (nowInMs - current.iterationStartMs)
  cb(null, { current: current.current, ttl })
}

/**
 * Refund a slot previously consumed by `incr`, i.e. decrement the counter for
 * `ip` without going below zero.
 *
 * Same argument contract as `incr`/`read` (`ip, cb, timeWindow, max`). This is
 * the counterpart of `incr` and is used to give back a reserved slot when the
 * consume-then-refund login flow succeeds (`{ refund: true }`). The window is
 * preserved: the entry keeps its current iteration start and ttl, only the
 * count is reduced by one (floored at 0).
 *
 * @param {string} ip
 * @param {(err: Error | null, res: { current: number, ttl: number }) => void} cb
 * @param {number} timeWindow
 * @param {number} [max]
 */
LocalStore.prototype.decr = function (ip, cb, timeWindow, max) {
  const nowInMs = Date.now()
  const current = this.lru.get(ip)

  if (!current || current.iterationStartMs + current.windowTtl <= nowInMs) {
    // Item doesn't exist or has expired: nothing to refund
    cb(null, { current: 0, ttl: 0 })
    return
  }

  if (current.current > 0) {
    --current.current
  }

  const ttl = current.windowTtl - (nowInMs - current.iterationStartMs)
  this.lru.set(ip, current)
  cb(null, { current: current.current, ttl })
}

LocalStore.prototype.child = function (routeOptions) {
  if (routeOptions.groupId) {
    // Share the parent's LRU so routes in the same group collide on the same key
    const child = Object.create(LocalStore.prototype)
    child.continueExceeding = routeOptions.continueExceeding
    child.exponentialBackoff = routeOptions.exponentialBackoff
    child.lru = this.lru // reuse parent's cache, not a new one
    return child
  }
  // fallback: existing per-route behavior — fresh LRU
  return new LocalStore(routeOptions.continueExceeding, routeOptions.exponentialBackoff, routeOptions.cache)
}

module.exports = LocalStore
