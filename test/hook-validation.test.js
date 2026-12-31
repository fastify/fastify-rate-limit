'use strict'
const { test } = require('node:test')
const Fastify = require('fastify')
const rateLimit = require('../index')

test('route hook set to undefined or null inherits the global hook', async (t) => {
  t.plan(6)
  const fastify = Fastify()

  await fastify.register(rateLimit, { global: false })

  fastify.get(
    '/undefined-hook',
    {
      config: {
        rateLimit: { max: 1, timeWindow: 10000, hook: undefined }
      }
    },
    async () => 'hello!'
  )

  fastify.get(
    '/null-hook',
    {
      config: {
        rateLimit: { max: 1, timeWindow: 10000, hook: null }
      }
    },
    async () => 'hello!'
  )

  let res = await fastify.inject('/undefined-hook')
  t.assert.deepStrictEqual(res.statusCode, 200)
  t.assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '0')

  res = await fastify.inject('/undefined-hook')
  t.assert.deepStrictEqual(res.statusCode, 429)

  res = await fastify.inject('/null-hook')
  t.assert.deepStrictEqual(res.statusCode, 200)
  t.assert.deepStrictEqual(res.headers['x-ratelimit-remaining'], '0')

  res = await fastify.inject('/null-hook')
  t.assert.deepStrictEqual(res.statusCode, 429)
})

test('invalid global hook throws instead of silently disabling the limiter', async (t) => {
  t.plan(1)
  const fastify = Fastify()

  await t.assert.rejects(async () => {
    await fastify.register(rateLimit, { hook: 'prehandler' })
    await fastify.ready()
  }, { message: 'hook must be one of: onRequest, preParsing, preValidation, preHandler' })
})

test('invalid route hook throws instead of silently disabling the limiter', async (t) => {
  t.plan(1)
  const fastify = Fastify()

  await fastify.register(rateLimit, { global: false })

  t.assert.throws(() => {
    fastify.get(
      '/',
      {
        config: {
          rateLimit: { max: 1, timeWindow: 10000, hook: 'onResponse' }
        }
      },
      async () => 'hello!'
    )
  }, { message: 'hook must be one of: onRequest, preParsing, preValidation, preHandler' })
})
