import { createRoute, z } from '@hono/zod-openapi'
import { createRouter, ErrorSchema } from '../lib/router.js'

const HelloResponse = z
  .object({
    message: z.string().openapi({ example: 'Hello world' }),
  })
  .openapi('HelloResponse')

const HelloInput = z
  .object({
    name: z.string().min(1).openapi({ example: 'Ada' }),
    language: z.enum(['en', 'de']).default('en'),
  })
  .openapi('HelloInput')

const greetings = { en: 'Hello', de: 'Hallo' } as const

const getHello = createRoute({
  method: 'get',
  path: '/',
  summary: 'Say hello',
  tags: ['hello'],
  request: {
    query: z.object({
      name: z.string().min(1).optional().openapi({ example: 'Ada' }),
    }),
  },
  responses: {
    200: {
      description: 'Greeting',
      content: { 'application/json': { schema: HelloResponse } },
    },
    422: {
      description: 'Invalid input',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
})

const postHello = createRoute({
  method: 'post',
  path: '/',
  summary: 'Say hello in a given language',
  tags: ['hello'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: HelloInput } },
    },
  },
  responses: {
    200: {
      description: 'Greeting',
      content: { 'application/json': { schema: HelloResponse } },
    },
    422: {
      description: 'Invalid input',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
})

export const helloRoutes = createRouter()
  .openapi(getHello, (c) => {
    const { name } = c.req.valid('query')
    return c.json({ message: `Hello ${name ?? 'world'}` }, 200)
  })
  .openapi(postHello, (c) => {
    const { name, language } = c.req.valid('json')
    return c.json({ message: `${greetings[language]} ${name}` }, 200)
  })
