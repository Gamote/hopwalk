# Frameworks

These pages show how to get the visitor's address in your framework. The examples use the settings for one load balancer, so replace them with [your own](../setups/README.md).

A server or an API:

- [Fastify](fastify.md)
- [Express](express.md)
- [Hono](hono.md)
- [Koa](koa.md)
- [NestJS](nestjs.md)
- [Elysia](elysia.md)
- [h3 and Nitro](h3-and-nitro.md)

A website:

- [Next.js](nextjs.md)
- [Nuxt](nuxt.md)
- [SvelteKit](sveltekit.md)
- [Astro](astro.md)
- [React Router](react-router.md)
- [TanStack Start](tanstack-start.md)
- [SolidStart](solidstart.md)

GraphQL or tRPC:

- [GraphQL](graphql.md)
- [tRPC](trpc.md)

Live connections:

- [`ws`](ws.md)
- [Socket.IO](socket-io.md)

Without a framework:

- [Node's own server](node.md)
- [Bun's own server](bun.md)
- [Deno's own server](deno.md)

Something else:

- [Another framework](another-framework.md)

## AWS Lambda, Netlify, Vercel and Cloudflare Workers

These platforms call your code with a request, so there is nothing to register. Two of them can also run a server of your own, and there you register the package for your framework as usual: [Lambda Web Functions](../setups/aws-lambda.md#web-functions) and [Netlify Server](../setups/netlify.md#netlify-server). Choose your setup has a complete example for each: [AWS Lambda](../setups/aws-lambda.md), [Netlify](../setups/netlify.md), [Vercel](../setups/vercel.md) and [Cloudflare Workers](../setups/cloudflare-workers.md).
