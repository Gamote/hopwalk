# Getting started

In this guide you add hopwalk to a small Fastify app, send it a made-up address and see what the app makes of it. [Frameworks](frameworks/README.md) shows what changes if you don't use Fastify.

## 1. Start an app

Install the packages in an empty folder:

```sh
pnpm add hopwalk @hopwalk/adapter-fastify fastify
```

Save this as `app.mjs`:

```ts
import Fastify from "fastify";
import { Assurance, Hopwalk } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";

const hopwalk = new Hopwalk({ minimumAssurance: Assurance.WEAK });
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify); // before the routes

app.get("/", (request) => {
  const { visitor } = hopwalkFastify.resolve(request);
  return `${visitor?.ip ?? "unknown"}\n`;
});

await app.listen({ port: 3000 });
```

Start it with `node app.mjs`, and send two requests from a second terminal. The second one claims to come from somewhere else:

```console
$ curl http://127.0.0.1:3000
127.0.0.1
$ curl -H "X-Forwarded-For: 192.0.2.1" http://127.0.0.1:3000
127.0.0.1
```

The header makes no difference. You haven't named a proxy yet, so hopwalk takes the address of whoever connected, and none from a header.

In its own terminal, the app now shows the warning `PROXY_NOT_IN_SETTINGS`. A request from this machine with another address in that header is what a forgotten proxy looks like. Here you wrote the header yourself, so there is nothing to fix.

`visitor` holds the visitor's address if hopwalk is sure enough of it, and `minimumAssurance` says how sure you need to be. `WEAK` is fine for this guide, and [How it works](how-it-works.md#weak-and-strong) explains the choice.

## 2. Add a proxy

Suppose nginx runs on the same machine, in front of your app. Every request now comes from nginx at `127.0.0.1`, with the visitor's address at the end of `X-Forwarded-For`. Replace the `hopwalk` import and the line with `new Hopwalk` with the following, and restart the app:

```ts
import { Assurance, Hopwalk, proxy, specialRanges } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "nginx",
      trust: specialRanges.loopback, // this machine's own addresses
      reads: { forwardedFor: 1 }, // nginx adds one address
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

`curl` runs on the same machine, so it can send what nginx would send for a visitor at 203.0.113.7. In the second request, that visitor had already put a made-up address in the header:

```console
$ curl -H "X-Forwarded-For: 203.0.113.7" http://127.0.0.1:3000
203.0.113.7
$ curl -H "X-Forwarded-For: 192.0.2.1, 203.0.113.7" http://127.0.0.1:3000
203.0.113.7
```

The visitor wrote `192.0.2.1` and nginx added the real address after it. hopwalk reads only what nginx added.

## 3. Go around the proxy

Now suppose the proxy is a load balancer on other machines. Change the same lines once more and restart:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({
      name: "load-balancer",
      trust: ["10.10.0.0/16"], // the network of the load balancer
      reads: { forwardedFor: 1 },
    }),
  ],
  minimumAssurance: Assurance.WEAK,
});
```

`10.10.0.0/16` is an example, and means every address that starts with `10.10.`. For your own app, [find the addresses of your proxy](setups/README.md#find-the-addresses-of-your-proxy) first.

Your own request no longer comes from the proxy:

```console
$ curl -H "X-Forwarded-For: 192.0.2.1" http://127.0.0.1:3000
unknown
```

The request didn't come through the load balancer, so hopwalk has no reason to believe what its header says. Whenever an address is missing, print `hopwalkFastify.resolve(request).explain()` in the route to find out why:

```text
connection: TCP 127.0.0.1
proxy load-balancer: NOT_TRUSTED
client: 127.0.0.1 via connection, STRONG
protocol: http via connection
fully trusted: no
stopped at: load-balancer, NOT_TRUSTED
see https://github.com/Gamote/hopwalk/blob/main/docs/guides/troubleshooting.md#not_trusted
anomaly: REQUIRED_PROXY_NOT_TRUSTED, INTEGRITY (proxy load-balancer)
```

`client` is the last address that hopwalk reached, here your own machine. It is `STRONG`, because nobody can make up the address of a connection, but it didn't come through the load balancer. That is why `fully trusted` says `no`, and why there is no `visitor`. The words in capitals are [codes](reference/codes.md) that you can look up.

## 4. Write your own settings

Your settings list the proxies in front of your app, starting with the one nearest to it. For each proxy you say which addresses it connects from, in `trust`, and where it puts the visitor's address, in `reads`. [Choose your setup](setups/README.md) has both for the most common proxies.

Your own machine usually has no proxy, so leave the list empty there. This example does that only if `NODE_ENV` is `development`, so a server where you forgot to set the variable still uses the real settings:

```ts
import { Assurance, Hopwalk, proxy } from "hopwalk";

const loadBalancer = proxy({
  name: "load-balancer",
  trust: ["10.10.0.0/16"],
  reads: { forwardedFor: 1 },
});
const hopwalk = new Hopwalk({
  proxies: process.env.NODE_ENV === "development" ? [] : [loadBalancer],
  minimumAssurance: Assurance.WEAK,
});
```

If your app runs in more places than these two, use [different settings for each environment](setups/README.md#different-settings-for-each-environment).

Print `hopwalk.describeSettings()` once. It puts your settings into words, so that you can check that they match what you meant.
