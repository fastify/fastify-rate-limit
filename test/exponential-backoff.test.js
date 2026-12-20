'use strict'
const { test } = require('node:test')
const assert = require('node:assert')
const Fastify = require('fastify')
const rateLimit = require('../index')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('Exponential Backoff', async () => {
  const fastify = Fastify()

  // Register rate limit plugin with exponentialBackoff set to true in routeConfig
  await fastify.register(rateLimit, { max: 2, timeWindow: 500 })

  fastify.get(
    '/expoential-backoff',
    {
      config: {
        rateLimit: {
          max: 2,
          timeWindow: 500,
          exponentialBackoff: true
        }
      }
    },
    async () => 'exponential backoff applied!'
  )

  // Test
  const res = await fastify.inject({ url: '/expoential-backoff', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 200)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '1')

  const res2 = await fastify.inject({ url: '/expoential-backoff', method: 'GET' })
  assert.deepStrictEqual(res2.statusCode, 200)
  assert.deepStrictEqual(res2.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res2.headers['x-ratelimit-remaining'], '0')

  const res3 = await fastify.inject({ url: '/expoential-backoff', method: 'GET' })
  assert.deepStrictEqual(res3.statusCode, 429)
  assert.deepStrictEqual(res3.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res3.headers['x-ratelimit-remaining'], '0')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 1 second'
    },
    JSON.parse(res3.payload)
  )

  const res4 = await fastify.inject({ url: '/expoential-backoff', method: 'GET' })
  assert.deepStrictEqual(res4.statusCode, 429)
  assert.deepStrictEqual(res4.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res4.headers['x-ratelimit-remaining'], '0')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 1 second'
    },
    JSON.parse(res4.payload)
  )

  // Wait for the window to reset
  await sleep(1000)
  const res5 = await fastify.inject({ url: '/expoential-backoff', method: 'GET' })
  assert.deepStrictEqual(res5.statusCode, 200)
  assert.deepStrictEqual(res5.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res5.headers['x-ratelimit-remaining'], '1')
})

test('Global Exponential Backoff', async () => {
  const fastify = Fastify()

  // Register rate limit plugin with exponentialBackoff set to true in routeConfig
  await fastify.register(rateLimit, { max: 2, timeWindow: 500, exponentialBackoff: true })

  fastify.get(
    '/expoential-backoff-global',
    {
      config: {
        rateLimit: {
          max: 2,
          timeWindow: 500
        }
      }
    },
    async () => 'exponential backoff applied!'
  )

  // Test
  let res
  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 200)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '1')

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 200)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '0')

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 1 second'
    },
    JSON.parse(res.payload)
  )

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 1 second'
    },
    JSON.parse(res.payload)
  )

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 2 seconds'
    },
    JSON.parse(res.payload)
  )

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 4 seconds'
    },
    JSON.parse(res.payload)
  )
})

test('MAx safe Exponential Backoff', async () => {
  const fastify = Fastify()

  // Register rate limit plugin with exponentialBackoff set to true in routeConfig
  await fastify.register(rateLimit, { max: 2, timeWindow: 500, exponentialBackoff: true })

  fastify.get(
    '/expoential-backoff-global',
    {
      config: {
        rateLimit: {
          max: 2,
          timeWindow: '285421 years'
        }
      }
    },
    async () => 'exponential backoff applied!'
  )

  // Test
  let res
  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 200)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '1')

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 200)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '0')

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 285421 years'
    },
    JSON.parse(res.payload)
  )

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 285421 years'
    },
    JSON.parse(res.payload)
  )

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 285421 years'
    },
    JSON.parse(res.payload)
  )

  res = await fastify.inject({ url: '/expoential-backoff-global', method: 'GET' })
  assert.deepStrictEqual(res.statusCode, 429)
  assert.deepStrictEqual(res.headers['x-ratelimit-limit'], '2')
  assert.deepStrictEqual(
    {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded, retry in 285421 years'
    },
    JSON.parse(res.payload)
  )
})

test('LocalStore enforces the extended exponential backoff window', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })

  const fastify = Fastify()
  await fastify.register(rateLimit, { max: 2, timeWindow: 500, exponentialBackoff: true })
  fastify.get('/', async () => 'ok')

  const res1 = await fastify.inject('/')
  assert.deepStrictEqual(res1.statusCode, 200)
  const res2 = await fastify.inject('/')
  assert.deepStrictEqual(res2.statusCode, 200)
  const res3 = await fastify.inject('/')
  assert.deepStrictEqual(res3.statusCode, 429)
  assert.deepStrictEqual(res3.headers['retry-after'], '1')

  // Fourth request extends the window to 1000ms
  const res4 = await fastify.inject('/')
  assert.deepStrictEqual(res4.statusCode, 429)
  assert.deepStrictEqual(res4.headers['retry-after'], '1')

  // Past the base 500ms window but still inside the advertised 1000ms backoff
  t.mock.timers.tick(600)

  const res5 = await fastify.inject('/')
  assert.deepStrictEqual(res5.statusCode, 429)
  assert.deepStrictEqual(res5.headers['retry-after'], '2')

  // Once the extended 2000ms window fully elapses, the counter resets
  t.mock.timers.tick(2000)

  const res6 = await fastify.inject('/')
  assert.deepStrictEqual(res6.statusCode, 200)
  assert.deepStrictEqual(res6.headers['x-ratelimit-remaining'], '1')
})

test('LocalStore keeps the ban active for the extended exponential backoff window', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })

  const fastify = Fastify()
  await fastify.register(rateLimit, { max: 2, timeWindow: 500, exponentialBackoff: true, ban: 2 })
  fastify.get('/', async () => 'ok')

  for (const expected of [200, 200, 429, 429]) {
    const res = await fastify.inject('/')
    assert.deepStrictEqual(res.statusCode, expected)
  }

  const banned = await fastify.inject('/')
  assert.deepStrictEqual(banned.statusCode, 403)
  assert.deepStrictEqual(banned.headers['retry-after'], '2')

  // Past the base 500ms window but still inside the 2000ms ban window
  t.mock.timers.tick(600)

  const stillBanned = await fastify.inject('/')
  assert.deepStrictEqual(stillBanned.statusCode, 403)
})

test('LocalStore peek reports the extended exponential backoff window', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })

  const fastify = Fastify()
  await fastify.register(rateLimit, { global: false })
  const checkRateLimit = fastify.createRateLimit({ max: 2, timeWindow: 1000, exponentialBackoff: true })
  fastify.get('/consume', async (req) => checkRateLimit(req))
  fastify.get('/peek', async (req) => checkRateLimit(req, { increment: false }))

  // Fourth consume sets a 2000ms backoff window
  for (let i = 0; i < 4; i++) await fastify.inject('/consume')

  // 500ms left in the 2000ms backoff window
  t.mock.timers.tick(1500)

  const peek = (await fastify.inject('/peek')).json()
  assert.deepStrictEqual(peek.isExceeded, true)
  assert.deepStrictEqual(peek.remaining, 0)
  assert.deepStrictEqual(peek.ttl, 500)
})
