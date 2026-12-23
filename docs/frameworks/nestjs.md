# NestJS

NestJS runs on Express or on Fastify, and you use hopwalk's adapter for the one below it. These examples are for Fastify, and [Express](#on-express) differs in two lines.

```sh
pnpm add hopwalk @hopwalk/adapter-fastify
```

Give your settings a file of their own, together with a [decorator](https://docs.nestjs.com/custom-decorators) that hands the visitor to a route:

```ts
// hopwalk.ts
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import { Hopwalk, ipRanges, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ipRanges(["10.10.0.0/16"], {
        exclusive: "the firewall lets only the load balancer in",
      }),
      reads: { forwardedFor: 1 },
      edge: true,
    }),
  ],
});
export const hopwalkFastify = fastifyAdapter(hopwalk);

/** Gives a route the visitor, as in `index(@Visitor() visitor: ClientAddress["visitor"])`. */
export const Visitor = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    hopwalkFastify.resolve(context.switchToHttp().getRequest()).visitor,
);
```

Register the adapter in the file that starts your app, before `listen`:

```ts
// main.ts
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { ClientAddress } from "hopwalk";
import { hopwalkFastify, Visitor } from "./hopwalk.js";

@Controller()
class AppController {
  @Get()
  index(@Visitor() visitor: ClientAddress["visitor"]) {
    return { ip: visitor?.ip ?? "unknown" };
  }
}

@Module({ controllers: [AppController] })
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  await app.register(hopwalkFastify);
  await app.listen(3000);
}
void bootstrap();
```

`visitor` is `undefined` when a check failed, or when hopwalk isn't as sure of the address as [`minimumAssurance`](../reference/settings.md#minimumassurance) asks for. So decide what your route does without an address. NestJS doesn't compare the type that you write behind `@Visitor()` with what the decorator gives, so copy it from here.

Don't use `@Ip()`, and leave `trust proxy` and `trustProxy` off. The pages on [Fastify](fastify.md) and [Express](express.md) say why, and [Switch to hopwalk](../guides/switch-to-hopwalk.md) shows how to replace them.

If you forget to register the adapter, routes still get the visitor, but not for someone who left early. hopwalk then logs the warning `ADAPTER_REGISTERED_LATE` once.

## Let only some addresses in

`allowOnly` and `allowAllExcept` make [a list of addresses](../guides/allow-or-block-addresses.md) into a hook for Fastify. In NestJS a [guard](https://docs.nestjs.com/guards) is the better place, since it stands beside the route that it protects. This function makes one out of a list:

```ts
// list-guard.ts
import { type CanActivate, ForbiddenException, Logger } from "@nestjs/common";
import { AccessRefusedError } from "hopwalk";
import type { hopwalkFastify } from "./hopwalk.js";

export function listGuard(list: ReturnType<typeof hopwalkFastify.allowOnly>): CanActivate {
  return {
    canActivate(context) {
      const http = context.switchToHttp();
      let allowed = false;
      list(http.getRequest(), http.getResponse(), (refused) => {
        if (refused instanceof AccessRefusedError)
          Logger.warn(`${refused.reason} ${refused.clientIp}`, "listGuard");
        if (refused) throw new ForbiddenException("Forbidden", { cause: refused });
        allowed = true;
      });
      return allowed;
    },
  };
}
```

Put it on a route or on a whole controller:

```ts
import { Controller, Get, UseGuards } from "@nestjs/common";
import { hopwalkFastify } from "./hopwalk.js";
import { listGuard } from "./list-guard.js";

@Controller("admin")
@UseGuards(listGuard(hopwalkFastify.allowOnly(["198.51.100.0/24"])))
export class AdminController {
  @Get()
  index() {
    return "only for the office";
  }
}
```

Everybody else gets NestJS's own answer with the status 403. NestJS doesn't log that by itself, so the guard writes down [the reason](../reference/codes.md#refused-requests) and the address.

For all routes at once, write `app.useGlobalGuards(listGuard(...))` in `main.ts`. A guard covers only routes, so files that your app serves stay open. To cover them as well, give the list to Fastify, after the adapter: `app.getHttpAdapter().getInstance().addHook("onRequest", hopwalkFastify.allowOnly([...]))`. A stranger gets a 403 there too. NestJS 11 logs each of them as an error. NestJS 12 logs nothing, but an [exception filter](https://docs.nestjs.com/exception-filters) finds the `AccessRefusedError` in the exception's `cause`.

Don't use a list as a NestJS middleware, as in `consumer.apply(list).forRoutes("admin")`. On Fastify, a middleware gets another request object than the adapter does, and the list refuses everybody.

## Limit requests

[`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting) counts by the address of the connection, so all visitors behind your proxy share one limit. Give it [the key](../guides/limit-requests.md) from hopwalk instead:

```sh
pnpm add @nestjs/throttler
```

```ts
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { hopwalkFastify } from "./hopwalk.js";

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 100 }],
      getTracker: (_request, context) =>
        hopwalkFastify.resolve(context.switchToHttp().getRequest()).rateLimitKey(),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class LimitModule {}
```

The limit works once `LimitModule` is in the `imports` of your `AppModule`.

## On Express

Install `@hopwalk/adapter-express`, and write `export const hopwalkExpress = expressAdapter(hopwalk)` in `hopwalk.ts`. In `main.ts`, `app.use(hopwalkExpress)` takes the place of `app.register`. The decorator, the guard and the throttler stay the same, with the other name.

A list for the whole app, files included, is `app.use(hopwalkExpress.allowOnly([...]))` there, after the adapter. What NestJS logs is the same as on Fastify.

## WebSockets

The request that opens a WebSocket never passes the adapter. Export `hopwalk` from `hopwalk.ts` as well, and ask it in [`handleConnection`](https://docs.nestjs.com/websockets/gateways) of your gateway, with `hopwalk.resolve(nodeInput(request)).visitor`. `nodeInput` comes from `@hopwalk/adapter-node`. With `ws`, `request` is the second argument of `handleConnection`, and with Socket.IO it is `client.request`.

A guard on a gateway is asked for its messages and not when somebody connects. A stranger whom it refuses stays connected and hears what you send to everyone, so a list belongs [where the connection opens](../guides/allow-or-block-addresses.md#what-a-list-covers).

## Where to go next

- [GraphQL](graphql.md#in-nestjs) has the decorator for a resolver.
- [Choose your setup](../setups/README.md) has the settings for what stands in front of your app.
- [http or https](../guides/http-or-https.md) makes `request.protocol` right behind a proxy with the certificate.
- [Log addresses](../guides/log-addresses.md) shows what to write into a log.
- [Testing](../guides/testing.md) shows how to send your app requests like the ones from your proxy.
