# How it works

Each proxy notes who connected to it, usually at the end of the `X-Forwarded-For` header. Visitors can send the same header, so the beginning of it proves nothing:

```text
X-Forwarded-For: 192.0.2.1,   203.0.113.7,   172.68.4.9
                 made up      Cloudflare     your load balancer
                 by the       added this     added this
                 visitor
```

hopwalk doesn't guess which of these addresses is the right one. It starts from the only address that a visitor can't make up, the one of the network connection, and works its way back one proxy at a time.

## From proxy to proxy

At each proxy in your settings, hopwalk first checks that the address it has reached so far belongs to that proxy, by comparing it with `trust`. Only then does it read who connected to the proxy, from the place that `reads` names. With the address it finds there, it goes on to the next proxy.

For a visitor at `203.0.113.7` who comes through Cloudflare and your load balancer, that looks like this:

1. The connection comes from `10.10.3.21`. This is your load balancer, so hopwalk reads the address it added, `172.68.4.9`.
2. `172.68.4.9` belongs to Cloudflare, so hopwalk reads the address in Cloudflare's `CF-Connecting-IP` header, `203.0.113.7`.
3. There is no other proxy in the settings, so `203.0.113.7` is the visitor.

hopwalk never read the made-up `192.0.2.1`. [Known attacks](known-attacks.md) lists other ways to fake an address, and what hopwalk does about each.

hopwalk stops early when the address it has reached doesn't belong to the proxy, because the request went around it or the settings are wrong. It also stops when the proxy sent no address, or something that isn't one. Either way you get no visitor, and [Troubleshooting](guides/troubleshooting.md) shows how to find out where it stopped. The exception is a proxy that you marked as `required: false`. Visitors may go around that one, so hopwalk goes on as if it weren't in the list: it checks the next proxy with the same address. After the last one, that address is the visitor's.

## Weak and strong

An address is `STRONG` when nobody outside your own setup can have made it up. It is `WEAK` when hopwalk knows a proxy only by addresses that others can use too, since one of them may be able to fake it.

Cloudflare is a good example. All its customers reach your app from the same addresses, so an address that comes through Cloudflare is `WEAK` until you add proof that it was your own Cloudflare account. The same goes for your own load balancer, as long as other machines in its network can connect to your app as well.

In the code this strength is called assurance. With `minimumAssurance` in your settings you say how strong an address has to be before you get it as `visitor`. `Assurance.STRONG` accepts only a `STRONG` address and is the default, while `Assurance.WEAK` accepts either. For a place that needs another strength than the rest of your app, there is [`clientWith`](reference/result.md#clientwith). `WEAK` is enough for logs and statistics, and for limits that someone determined may get around. Ask for `STRONG` whenever the address lets someone in, as with an allow-list.

Which one you get depends on how hopwalk recognizes your proxies. Address ranges alone give you `WEAK`. A secret that only the proxy knows gives you `STRONG`, and so does your own promise that nobody else can connect from those addresses. hopwalk can't check a promise, so it asks you to write down why it holds. [What `trust` takes](reference/settings.md#what-trust-takes) lists every way. Without any proxies, the address of the connection is `STRONG`.

With several proxies, the weakest one decides. A platform that calls your code, such as AWS Lambda, counts as `WEAK` as well, because hopwalk can't see who else may call it.

### A proxy missing from your settings

If you forget a proxy, every visitor seems to have its address. An allow-list for your own network would then let all of them in, because that address is usually a private one.

hopwalk can often tell. When the address it ends at is private, and a public one comes before it in `X-Forwarded-For` or `Forwarded`, a visitor from outside probably came through a proxy that you didn't name, or through several. On the app's own machine, at `127.0.0.1`, any address of another machine is enough. You still get the address, but only as `WEAK`, and hopwalk warns you once with `PROXY_NOT_IN_SETTINGS`. [Troubleshooting](guides/troubleshooting.md#i-get-the-proxys-address-or-the-same-one-for-everybody) shows how to find the proxy. A server of yours that [calls your API for a visitor](guides/call-another-service.md#a-frontend-server-that-calls-your-api) looks the same, and so does an office whose computers have public addresses and reach you through its own proxy.

It can't tell when the forgotten proxy doesn't add the visitor to `X-Forwarded-For` or `Forwarded`. The proxy's own private address then stands there alone, as if a colleague at that address had opened your app. You get it as the visitor's, even as `STRONG` and without a warning, and an allow-list for your own network lets everybody in. Which setting prevents this depends on where the forgotten proxy stands:

- If it stands behind a proxy that you named, as between Cloudflare and your load balancer, keep that outer one required, as it is unless you write `required: false`. The address isn't one of Cloudflare's then, so you get none, with `REQUIRED_PROXY_NOT_TRUSTED`.
- If it stands in front of all the proxies you named, write [`edge: true`](reference/settings.md#edge) on the outermost one, such as a load balancer with nothing in front of it. When that one reports a private address, you get none, with `REPORT_INVALID`.

If visitors may skip Cloudflare, you can use neither: Cloudflare is then `required: false`, and your app doesn't start with `edge: true` on the load balancer behind it. Make sure there that each of your proxies adds the address it sees to `X-Forwarded-For`, so that hopwalk can tell.

## Fully trusted

A result holds the address in two places. `visitor` is there only if every check passed, so use it for decisions.

`result.client` is the last address that hopwalk reached, even after a failed check. That is useful in a log, but not safe for a decision, because it can be the address of a proxy. `result.fullyTrusted` says whether every check passed.

## What hopwalk can't see

hopwalk works with your settings and the request, and nothing else. It makes no network calls and reads no environment variables, so for some things it has to take your word.

One is your network. When you write `exclusive: "the security group lets only the load balancer in"`, hopwalk believes you. Another is how your proxy is set up. If it passes on what the visitor wrote, instead of adding the address itself, hopwalk can't tell.

Don't use an address as a login either: many people can share one, and anyone can use a VPN.
