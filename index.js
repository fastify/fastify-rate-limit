'use strict'

const { isIPv6 } = require('node:net')
const { Address6 } = require('ip-address')
const fp = require('fastify-plugin')
const { parse, format } = require('@lukeed/ms')

const LocalStore = require('./store/LocalStore')
const RedisStore = require('./store/RedisStore')

const defaultMax = 1000
const defaultTimeWindow = 60000
const defaultHook = 'onRequest'
const defaultIPv6Subnet = 64

const defaultHeaders = {
  rateLimit: 'x-ratelimit-limit',
  rateRemaining: 'x-ratelimit-remaining',
  rateReset: 'x-ratelimit-reset',
  retryAfter: 'retry-after'
}

const draftSpecHeaders = {
  rateLimit: 'ratelimit-limit',
  rateRemaining: 'ratelimit-remaining',
  rateReset: 'ratelimit-reset',
  retryAfter: 'retry-after'
}

function normalizeIP (ip, ipv6Subnet = defaultIPv6Subnet) {
  if (!isIPv6(ip)) {
    return ip.toLowerCase()
  }

  const address = new Address6(ip)

  if (address.isMapped4()) {
    return address.to4().correctForm()
  }

  if (ipv6Subnet < 128) {
    return new Address6(`${ip}/${ipv6Subnet}`).startAddress().correctForm()
  }

  return address.correctForm()
}

function normalizeAllowList (allowList) {
  if (Array.isArray(allowList)) {
    return new Set(allowList)
  }

  return allowList || null
}

function normalizeIPv6Subnet (ipv6Subnet) {
  if (Number.isFinite(ipv6Subnet) && ipv6Subnet >= 0 && ipv6Subnet <= 128) {
    return Math.trunc(ipv6Subnet)
  }

  return defaultIPv6Subnet
}

const defaultKeyGenerator = (req, ipv6Subnet) => normalizeIP(req.ip, ipv6Subnet)

const defaultErrorResponse = (_req, context) => {
  const err = new Error(`Rate limit exceeded, retry in ${context.after}`)
  err.statusCode = context.statusCode
  return err
}

async function fastifyRateLimit (fastify, settings) {
  const globalParams = {
    global: (typeof settings.global === 'boolean') ? settings.global : true
  }

  if (typeof settings.enableDraftSpec === 'boolean' && settings.enableDraftSpec) {
    globalParams.enableDraftSpec = true
    globalParams.labels = draftSpecHeaders
  } else {
    globalParams.enableDraftSpec = false
    globalParams.labels = defaultHeaders
  }

  globalParams.addHeaders = Object.assign({
    [globalParams.labels.rateLimit]: true,
    [globalParams.labels.rateRemaining]: true,
    [globalParams.labels.rateReset]: true,
    [globalParams.labels.retryAfter]: true
  }, settings.addHeaders)

  globalParams.addHeadersOnExceeding = Object.assign({
    [globalParams.labels.rateLimit]: true,
    [globalParams.labels.rateRemaining]: true,
    [globalParams.labels.rateReset]: true
  }, settings.addHeadersOnExceeding)

  // Global maximum allowed requests
  if (Number.isFinite(settings.max) && settings.max >= 0) {
    globalParams.max = Math.trunc(settings.max)
  } else if (
    typeof settings.max === 'function'
  ) {
    globalParams.max = settings.max
  } else {
    globalParams.max = defaultMax
  }

  // Global time window
  if (Number.isFinite(settings.timeWindow) && settings.timeWindow >= 0) {
    globalParams.timeWindow = Math.trunc(settings.timeWindow)
  } else if (typeof settings.timeWindow === 'string') {
    globalParams.timeWindow = parse(settings.timeWindow)
  } else if (
    typeof settings.timeWindow === 'function'
  ) {
    globalParams.timeWindow = settings.timeWindow
  } else {
    globalParams.timeWindow = defaultTimeWindow
  }

  globalParams.hook = settings.hook || defaultHook
  globalParams.allowList = normalizeAllowList(settings.allowList)
  globalParams.ban = Number.isFinite(settings.ban) && settings.ban >= 0 ? Math.trunc(settings.ban) : -1
  globalParams.onBanReach = typeof settings.onBanReach === 'function' ? settings.onBanReach : null
  globalParams.onExceeding = typeof settings.onExceeding === 'function' ? settings.onExceeding : null
  globalParams.onExceeded = typeof settings.onExceeded === 'function' ? settings.onExceeded : null
  globalParams.continueExceeding = typeof settings.continueExceeding === 'boolean' ? settings.continueExceeding : false
  globalParams.exponentialBackoff = typeof settings.exponentialBackoff === 'boolean' ? settings.exponentialBackoff : false
  globalParams.ipv6Subnet = normalizeIPv6Subnet(settings.ipv6Subnet)

  globalParams.keyGenerator = typeof settings.keyGenerator === 'function'
    ? settings.keyGenerator
    : defaultKeyGenerator

  if (typeof settings.errorResponseBuilder === 'function') {
    globalParams.errorResponseBuilder = settings.errorResponseBuilder
    globalParams.isCustomErrorMessage = true
  } else {
    globalParams.errorResponseBuilder = defaultErrorResponse
    globalParams.isCustomErrorMessage = false
  }

  globalParams.skipOnError = typeof settings.skipOnError === 'boolean' ? settings.skipOnError : false

  const pluginComponent = {
    rateLimitRan: Symbol('fastify.request.rateLimitRan'),
    store: null
  }

  if (settings.store) {
    const Store = settings.store
    pluginComponent.store = new Store(globalParams)
  } else {
    if (settings.redis) {
      pluginComponent.store = new RedisStore(globalParams.continueExceeding, globalParams.exponentialBackoff, settings.redis, settings.nameSpace)
    } else {
      pluginComponent.store = new LocalStore(globalParams.continueExceeding, globalParams.exponentialBackoff, settings.cache)
    }
  }

  fastify.decorateRequest(pluginComponent.rateLimitRan, false)

  if (!fastify.hasDecorator('createRateLimit')) {
    fastify.decorate('createRateLimit', (options) => {
      const args = createLimiterArgs(pluginComponent, globalParams, options)
      return (req, callOptions) => applyRateLimit.apply(this, args.concat(req, callOptions))
    })
  }

  if (!fastify.hasDecorator('rateLimit')) {
    fastify.decorate('rateLimit', (options) => {
      const args = createLimiterArgs(pluginComponent, globalParams, options)
      return rateLimitRequestHandler(...args)
    })
  }

  const globalHookHandler = globalParams.global
    ? rateLimitRequestHandler(pluginComponent, globalParams)
    : null

  fastify.addHook('onRoute', (routeOptions) => {
    if (routeOptions.config?.rateLimit != null) {
      if (typeof routeOptions.config.rateLimit === 'object') {
        const newPluginComponent = Object.create(pluginComponent)
        const mergedRateLimitParams = mergeParams(globalParams, routeOptions.config.rateLimit, { routeInfo: routeOptions })
        newPluginComponent.store = pluginComponent.store.child(mergedRateLimitParams)

        addRouteRateHook(mergedRateLimitParams.hook, rateLimitRequestHandler(newPluginComponent, mergedRateLimitParams), routeOptions)
      } else if (routeOptions.config.rateLimit !== false) {
        throw new Error('Unknown value for route rate-limit configuration')
      }
    } else if (globalParams.global) {
      // As the endpoint does not have a custom configuration, use the global one
      addRouteRateHook(globalParams.hook, globalHookHandler, routeOptions)
    }
  })
}

function mergeParams (...params) {
  const result = Object.assign({}, ...params)

  if (Number.isFinite(result.timeWindow) && result.timeWindow >= 0) {
    result.timeWindow = Math.trunc(result.timeWindow)
  } else if (typeof result.timeWindow === 'string') {
    result.timeWindow = parse(result.timeWindow)
  } else if (typeof result.timeWindow !== 'function') {
    result.timeWindow = defaultTimeWindow
  }

  if (Number.isFinite(result.max) && result.max >= 0) {
    result.max = Math.trunc(result.max)
  } else if (typeof result.max !== 'function') {
    result.max = defaultMax
  }

  if (Number.isFinite(result.ban) && result.ban >= 0) {
    result.ban = Math.trunc(result.ban)
  } else {
    result.ban = -1
  }

  result.allowList = normalizeAllowList(result.allowList)
  result.ipv6Subnet = normalizeIPv6Subnet(result.ipv6Subnet)

  if (result.groupId !== undefined && typeof result.groupId !== 'string') {
    throw new Error('groupId must be a string')
  }

  return result
}

function createLimiterArgs (pluginComponent, globalParams, options) {
  if (typeof options === 'object') {
    const newPluginComponent = Object.create(pluginComponent)
    const mergedRateLimitParams = mergeParams(globalParams, options, { routeInfo: {} })
    newPluginComponent.store = newPluginComponent.store.child(mergedRateLimitParams)
    return [newPluginComponent, mergedRateLimitParams]
  }

  return [pluginComponent, globalParams]
}

function addRouteRateHook (hook, hookHandler, routeOptions) {
  if (Array.isArray(routeOptions[hook])) {
    routeOptions[hook] = [...routeOptions[hook], hookHandler]
  } else if (typeof routeOptions[hook] === 'function') {
    routeOptions[hook] = [routeOptions[hook], hookHandler]
  } else {
    routeOptions[hook] = [hookHandler]
  }
}

async function applyRateLimit (pluginComponent, params, req, callOptions) {
  const { store } = pluginComponent

  // Retrieve the key from the generator (the global one or the one defined in the endpoint)
  let key = params.keyGenerator === defaultKeyGenerator
    ? defaultKeyGenerator(req, params.ipv6Subnet)
    : await params.keyGenerator(req)
  const groupId = req.routeOptions.config?.rateLimit?.groupId

  if (groupId) {
    key += groupId
  }

  // Don't apply any rate limiting if in the allow list
  if (params.allowList) {
    if (typeof params.allowList === 'function') {
      if (await params.allowList(req, key)) {
        return {
          isAllowed: true,
          key
        }
      }
    } else if (params.allowList.has(key)) {
      return {
        isAllowed: true,
        key
      }
    }
  }

  const max = typeof params.max === 'number' ? params.max : await params.max(req, key)
  const timeWindow = typeof params.timeWindow === 'number' ? params.timeWindow : await params.timeWindow(req, key)
  let current = 0
  let ttl = 0
  let ttlInSeconds = 0

  let storeMethod = 'incr'
  if (callOptions?.increment === false) storeMethod = 'read'
  if (callOptions?.refund === true) storeMethod = 'decr'

  // `{ increment: false }` requires the store to implement a non-mutating
  // `read` method, and `{ refund: true }` requires a `decr` method. Custom
  // stores may not implement them, so fail fast with a clear message instead
  // of a cryptic "store[storeMethod] is not a function" TypeError.
  if (storeMethod === 'read' && typeof store.read !== 'function') {
    throw new Error('The configured rate-limit store does not implement a `read` method, which is required to use `{ increment: false }`')
  }
  if (storeMethod === 'decr' && typeof store.decr !== 'function') {
    throw new Error('The configured rate-limit store does not implement a `decr` method, which is required to use `{ refund: true }`')
  }

  try {
    const res = await new Promise((resolve, reject) => {
      store[storeMethod](key, (err, res) => {
        err ? reject(err) : resolve(res)
      }, timeWindow, max)
    })

    current = res.current
    ttl = res.ttl
    ttlInSeconds = Math.ceil(res.ttl / 1000)
  } catch (err) {
    if (!params.skipOnError) {
      throw err
    }
  }

  return {
    isAllowed: false,
    key,
    max,
    timeWindow,
    remaining: Math.max(0, max - current),
    ttl,
    ttlInSeconds,
    // A peek (`read`) gates a request that has not been counted yet, so the
    // limit is reached as soon as `current` equals `max`; a real request
    // (`incr`) only crosses the limit once it has been counted.
    isExceeded: storeMethod === 'read' ? current >= max : current > max,
    isBanned: params.ban !== -1 && current - max > params.ban
  }
}

function rateLimitRequestHandler (pluginComponent, params) {
  const { rateLimitRan, store } = pluginComponent
  const {
    keyGenerator,
    ipv6Subnet,
    allowList,
    groupId,
    max: maxOpt,
    timeWindow: timeWindowOpt,
    ban,
    skipOnError,
    onExceeding,
    onExceeded,
    onBanReach,
    errorResponseBuilder,
    labels,
    addHeaders,
    addHeadersOnExceeding
  } = params

  const isDefaultKeyGen = keyGenerator === defaultKeyGenerator
  const isAllowListFn = typeof allowList === 'function'
  const isStaticMax = typeof maxOpt === 'number'
  const isStaticTimeWindow = typeof timeWindowOpt === 'number'
  const hasBan = ban !== -1

  const headerLimit = labels.rateLimit
  const headerRemaining = labels.rateRemaining
  const headerReset = labels.rateReset
  const headerRetryAfter = labels.retryAfter

  const addLimitOnExceeding = Boolean(addHeadersOnExceeding[headerLimit])
  const addRemainingOnExceeding = Boolean(addHeadersOnExceeding[headerRemaining])
  const addResetOnExceeding = Boolean(addHeadersOnExceeding[headerReset])

  const addLimitOnExceeded = Boolean(addHeaders[headerLimit])
  const addRemainingOnExceeded = Boolean(addHeaders[headerRemaining])
  const addResetOnExceeded = Boolean(addHeaders[headerReset])
  const addRetryAfterOnExceeded = Boolean(addHeaders[headerRetryAfter])

  function finishIncr (req, res, done, key, max, err, storeRes) {
    let current = 0
    let ttl = 0
    let ttlInSeconds = 0

    if (err) {
      if (!skipOnError) {
        done(err)
        return
      }
    } else {
      current = storeRes.current
      ttl = storeRes.ttl
      ttlInSeconds = Math.ceil(ttl / 1000)
    }

    if (current <= max) {
      if (addLimitOnExceeding) { res.header(headerLimit, max) }
      if (addRemainingOnExceeding) { res.header(headerRemaining, max - current) }
      if (addResetOnExceeding) { res.header(headerReset, ttlInSeconds) }

      if (onExceeding) { onExceeding(req, key) }

      done()
      return
    }

    if (onExceeded) { onExceeded(req, key) }

    if (addLimitOnExceeded) { res.header(headerLimit, max) }
    if (addRemainingOnExceeded) { res.header(headerRemaining, 0) }
    if (addResetOnExceeded) { res.header(headerReset, ttlInSeconds) }
    if (addRetryAfterOnExceeded) { res.header(headerRetryAfter, ttlInSeconds) }

    const respCtx = {
      statusCode: 429,
      ban: false,
      max,
      ttl,
      after: format(ttlInSeconds * 1000, true)
    }

    if (hasBan && current - max > ban) {
      respCtx.statusCode = 403
      respCtx.ban = true
      if (onBanReach) { onBanReach(req, key) }
    }

    done(errorResponseBuilder(req, respCtx))
  }

  function runStore (req, res, done, key, max, timeWindow) {
    store.incr(key, (err, storeRes) => {
      finishIncr(req, res, done, key, max, err, storeRes)
    }, timeWindow, max)
  }

  function afterMax (req, res, done, key, max) {
    if (isStaticTimeWindow) {
      runStore(req, res, done, key, max, timeWindowOpt)
      return
    }

    const tw = timeWindowOpt(req, key)
    if (tw && typeof tw.then === 'function') {
      tw.then((resolvedTw) => runStore(req, res, done, key, max, resolvedTw), done)
      return
    }

    runStore(req, res, done, key, max, tw)
  }

  function afterAllowList (req, res, done, key) {
    if (isStaticMax) {
      afterMax(req, res, done, key, maxOpt)
      return
    }

    const maxVal = maxOpt(req, key)
    if (maxVal && typeof maxVal.then === 'function') {
      maxVal.then((resolvedMax) => afterMax(req, res, done, key, resolvedMax), done)
      return
    }

    afterMax(req, res, done, key, maxVal)
  }

  function afterKey (req, res, done, key) {
    if (groupId) {
      key += groupId
    }

    if (allowList) {
      if (isAllowListFn) {
        const allowed = allowList(req, key)
        if (allowed && typeof allowed.then === 'function') {
          allowed.then((val) => {
            if (val) {
              done()
            } else {
              afterAllowList(req, res, done, key)
            }
          }, done)
          return
        }
        if (allowed) {
          done()
          return
        }
      } else if (allowList.indexOf(key) !== -1) {
        done()
        return
      }
    }

    afterAllowList(req, res, done, key)
  }

  function runDynamic (req, res, done) {
    if (req[rateLimitRan]) {
      done()
      return
    }

    req[rateLimitRan] = true

    const key = isDefaultKeyGen
      ? defaultKeyGenerator(req, ipv6Subnet)
      : keyGenerator(req)

    if (key && typeof key.then === 'function') {
      key.then((resolvedKey) => afterKey(req, res, done, resolvedKey), done)
      return
    }

    afterKey(req, res, done, key)
  }

  function runFast (req, res, done) {
    if (req[rateLimitRan]) {
      done()
      return
    }

    req[rateLimitRan] = true

    let key = defaultKeyGenerator(req, ipv6Subnet)
    if (groupId) {
      key += groupId
    }

    if (allowList && allowList.indexOf(key) !== -1) {
      done()
      return
    }

    store.incr(key, (err, storeRes) => {
      finishIncr(req, res, done, key, maxOpt, err, storeRes)
    }, timeWindowOpt, maxOpt)
  }

  const runner = (isDefaultKeyGen && !isAllowListFn && isStaticMax && isStaticTimeWindow)
    ? runFast
    : runDynamic

  if (params.hook === 'preParsing') {
    return function rateLimitPreParsingHook (req, res, payload, done) {
      runner(req, res, (err) => {
        if (err) {
          done(err)
        } else {
          done(null, payload)
        }
      })
    }
  }

  return function rateLimitHook (req, res, done) {
    if (typeof done === 'function') {
      runner(req, res, done)
      return
    }

    return new Promise((resolve, reject) => {
      runner(req, res, (err) => {
        if (err) {
          reject(err)
        } else {
          resolve()
        }
      })
    })
  }
}

module.exports = fp(fastifyRateLimit, {
  fastify: '6.x',
  name: '@fastify/rate-limit'
})
module.exports.default = fastifyRateLimit
module.exports.fastifyRateLimit = fastifyRateLimit
module.exports.normalizeIP = normalizeIP
