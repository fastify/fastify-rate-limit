'use strict'

const { test, mock } = require('node:test')
const Fastify = require('fastify')
const rateLimit = require('../../index')

test('issue #480 - dynamic max returning NaN, undefined, negative, or Infinity falls back to defaultMax', async (t) => {
  for (const badValue of [NaN, undefined, -5, Infinity]) {
    const fastify = Fastify()
    await fastify.register(rateLimit, {
      max: async () => badValue,
      timeWindow: 1000
    })
    fastify.get('/', async () => 'ok')

    const res = await fastify.inject('/')
    t.assert.strictEqual(res.statusCode, 200)
    t.assert.strictEqual(res.headers['x-ratelimit-limit'], '1000')
    t.assert.strictEqual(res.headers['x-ratelimit-remaining'], '999')
  }
})

test('issue #480 - dynamic max truncates fractional values like static max', async (t) => {
  const fastify = Fastify()
  await fastify.register(rateLimit, {
    max: () => 2.9,
    timeWindow: 1000
  })
  fastify.get('/', async () => 'ok')

  const r1 = await fastify.inject('/')
  const r2 = await fastify.inject('/')
  const r3 = await fastify.inject('/')

  t.assert.strictEqual(r1.statusCode, 200)
  t.assert.strictEqual(r1.headers['x-ratelimit-limit'], '2')
  t.assert.strictEqual(r2.statusCode, 200)
  t.assert.strictEqual(r3.statusCode, 429)
})

test('issue #480 - dynamic timeWindow returning negative value falls back to defaultTimeWindow', async (t) => {
  const clock = mock.timers
  clock.enable({ apis: ['Date'] })
  t.after(() => clock.reset())

  const fastify = Fastify()
  await fastify.register(rateLimit, {
    max: 2,
    timeWindow: async () => -1000
  })
  fastify.get('/', async () => 'ok')

  const r1 = await fastify.inject('/')
  const r2 = await fastify.inject('/')
  const r3 = await fastify.inject('/')

  t.assert.strictEqual(r1.statusCode, 200)
  t.assert.strictEqual(r1.headers['x-ratelimit-reset'], '60')
  t.assert.strictEqual(r2.statusCode, 200)
  t.assert.strictEqual(r3.statusCode, 429)
})

test('issue #480 - dynamic timeWindow returning NaN, undefined, or Infinity falls back to defaultTimeWindow and expires', async (t) => {
  const clock = mock.timers
  clock.enable({ apis: ['Date'] })
  t.after(() => clock.reset())

  for (const badValue of [NaN, undefined, Infinity]) {
    const fastify = Fastify()
    await fastify.register(rateLimit, {
      max: 1,
      timeWindow: async () => badValue
    })
    fastify.get('/', async () => 'ok')

    const r1 = await fastify.inject('/')
    const r2 = await fastify.inject('/')
    t.assert.strictEqual(r1.statusCode, 200)
    t.assert.strictEqual(r1.headers['x-ratelimit-reset'], '60')
    t.assert.strictEqual(r2.statusCode, 429)

    clock.tick(60000)
    const r3 = await fastify.inject('/')
    t.assert.strictEqual(r3.statusCode, 200)
  }
})

test('issue #480 - dynamic timeWindow truncates fractional values like static timeWindow', async (t) => {
  const clock = mock.timers
  clock.enable({ apis: ['Date'] })
  t.after(() => clock.reset())

  const fastify = Fastify()
  await fastify.register(rateLimit, {
    max: 1,
    timeWindow: () => 1500.9
  })
  fastify.get('/', async () => 'ok')

  const r1 = await fastify.inject('/')
  const r2 = await fastify.inject('/')
  t.assert.strictEqual(r1.statusCode, 200)
  t.assert.strictEqual(r2.statusCode, 429)

  clock.tick(1500)
  const r3 = await fastify.inject('/')
  t.assert.strictEqual(r3.statusCode, 200)
})
