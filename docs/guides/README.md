# Guides

- [Switch to hopwalk](switch-to-hopwalk.md): from `trustProxy`, `trust proxy` or a package such as `request-ip`
- [Limit requests](limit-requests.md): count each visitor, also over IPv6
- [Allow or block addresses](allow-or-block-addresses.md): let only some addresses in, or keep some out
- [Log addresses](log-addresses.md): what to log, and how to keep less of an address
- [Give other tools the address](give-other-tools-the-address.md): for Sentry, OpenTelemetry, a logger or a login package
- [http or https](http-or-https.md): find out what the visitor used
- [The host name](host-name.md): find out which of your app's names they asked for
- [Share the address in your app](share-the-address.md): use it in several files, or put it on the request
- [Call another service](call-another-service.md): tell an API of yours who the visitor is
- [Keep a CDN's list up to date](keep-a-list-up-to-date.md): with a new version of the package, or while your app runs
- [Testing](testing.md): send your app requests that look like the ones from your proxy
- [Troubleshooting](troubleshooting.md): find out why an address is missing or wrong
- [Write a proxy](write-a-proxy.md): check a secret or a certificate, or read the address with your own code

## How strong the address has to be

Whenever your app decides something by the address, choose how strong it has to be and what happens when there is none:

| For           | Strength | When there is no visitor                   |
| ------------- | -------- | ------------------------------------------ |
| a rate limit  | `WEAK`   | count by the last address that is believed |
| an allow-list | `STRONG` | refuse                                     |
| a block list  | `WEAK`   | refuse                                     |

Never fall back to `request.ip`, because that skips every check that hopwalk made.

## Other headers from your proxy

A proxy can tell your app more than the address, such as the country a visitor is in. hopwalk doesn't read these headers, so take them from the request yourself. Ask first whether the request has a visitor and came through that proxy, because otherwise the header can be one that a stranger wrote:

```ts
import Fastify from "fastify";
import { Assurance, Hopwalk, proxy, ProxyStatus } from "hopwalk";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const hopwalk = new Hopwalk({
  proxies: [
    proxy({ name: "load-balancer", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } }),
    cloudflare({ trust: cloudflareRanges, required: false }), // partners connect to the load balancer directly
  ],
  minimumAssurance: Assurance.WEAK,
});
const hopwalkFastify = fastifyAdapter(hopwalk);

const app = Fastify();
await app.register(hopwalkFastify);

app.get("/", (request) => {
  const result = hopwalkFastify.resolve(request);
  const cameThroughCloudflare =
    result.visitor !== undefined && result.at("cloudflare").status === ProxyStatus.TRUSTED;
  const country = cameThroughCloudflare ? request.headers["cf-ipcountry"] : undefined;
  return { country: country ?? "unknown" };
});
```

You need both checks. Somebody who goes around Cloudflare is a visitor too, and can write any country into the header. And another customer of Cloudflare can send your app requests through it with a [Worker](../setups/cloudflare.md), a program that runs there. The `status` is `TRUSTED` then, but hopwalk gives you no visitor.

The same goes for every other header of this kind:

| What it says                            | Header                           | Where it comes from                                                                                                                                                        |
| --------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the country                             | `CF-IPCountry`                   | Cloudflare, with [IP geolocation](https://developers.cloudflare.com/network/ip-geolocation/) on                                                                            |
| the country                             | `CloudFront-Viewer-Country`      | CloudFront, when [a policy adds it](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html#cloudfront-headers-viewer-location)  |
| the country                             | a name that you choose           | Google Cloud's load balancer, with `{client_region}` in [a custom header](https://docs.cloud.google.com/load-balancing/docs/https/custom-headers-global)                   |
| the country                             | `X-Vercel-IP-Country`            | [Vercel](https://vercel.com/docs/headers/request-headers#x-vercel-ip-country), always                                                                                      |
| the name on a visitor's own certificate | `X-Amzn-Mtls-Clientcert-Subject` | an AWS load balancer that [verifies certificates](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/mutual-authentication.html#mtls-http-headers-verify) |

Turn the header on at the proxy before your app reads it. Not every vendor says what happens when a visitor sends the same header, so try it once. Send a request through the proxy with a value that can't be right, as in `curl -H "CF-IPCountry: ZZ" https://your-app.example.com`, and log what arrives in your app. If that is `ZZ`, don't use the header until your proxy removes or overwrites it.

Such a header is never stronger than the address. When the address is [`WEAK`](../how-it-works.md#weak-and-strong), others may be able to fake the header as well. That is good enough to choose a language, but not to decide who gets in. So before you let somebody in by the name on their certificate, make your load balancer [`STRONG`](../setups/aws-load-balancer.md). And a country that is worked out from an address is always [an estimate](https://developers.cloudflare.com/network/ip-geolocation/).

## Health checks

Your platform calls your app to see if it is still up. Those requests have no visitor, and often they don't come through your proxies either, so leave out their route wherever you need an address. The hook on [the page for Fastify](../frameworks/fastify.md) does that for the log. Do the same with anything else that runs on every request, such as a rate limit.
