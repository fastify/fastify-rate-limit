'use strict'
const { test } = require('node:test')
const Fastify = require('fastify')
const rateLimit = require('../index')

test('invalid global allowList throws instead of crashing on every request', async (t) => {
  t.plan(4)

  for (const allowList of ['127.0.0.1', 123, true, { '127.0.0.1': true }]) {
    const fastify = Fastify()

    await t.assert.rejects(async () => {
      await fastify.register(rateLimit, { allowList })
      await fastify.ready()
    }, { message: 'allowList must be an array, a Set, or a function' })
  }
})

test('invalid route allowList throws instead of crashing on every request', async (t) => {
  t.plan(1)
  const fastify = Fastify()

  await fastify.register(rateLimit, { global: false })

  t.assert.throws(() => {
    fastify.get(
      '/',
      {
        config: {
          rateLimit: { max: 1, timeWindow: 10000, allowList: '127.0.0.1' }
        }
      },
      async () => 'hello!'
    )
  }, { message: 'allowList must be an array, a Set, or a function' })
})

test('invalid manual allowList throws instead of crashing on every request', async (t) => {
  t.plan(1)
  const fastify = Fastify()

  await fastify.register(rateLimit, { global: false })
  await fastify.ready()

  t.assert.throws(() => {
    fastify.createRateLimit({ max: 1, timeWindow: 10000, allowList: 123 })
  }, { message: 'allowList must be an array, a Set, or a function' })
})

test('falsy allowList still means no allow list', async (t) => {
  t.plan(2)
  const fastify = Fastify()

  await fastify.register(rateLimit, { max: 1, timeWindow: 10000, allowList: false })

  fastify.get('/', async () => 'hello!')

  let res = await fastify.inject('/')
  t.assert.deepStrictEqual(res.statusCode, 200)

  res = await fastify.inject('/')
  t.assert.deepStrictEqual(res.statusCode, 429)
})
