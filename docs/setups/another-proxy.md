# Another proxy

For a proxy or a host that has no page here, look up two things in its documentation.

The first is which addresses it connects from, because they go in `trust`. If other customers share them, the result is `WEAK`. If its documentation doesn't name any, [log the address](README.md#find-the-addresses-of-your-proxy) that requests come from.

The second is how it passes on the visitor's address, which tells you what to write in `reads`:

- `{ forwardedFor: 1 }` when it adds the address to the end of `X-Forwarded-For`, or `2` when it adds two
- `{ header: "x-real-ip" }` when it writes the address to a separate header

If your app has to know [whether a visitor used `https`](../guides/http-or-https.md), look for a header with `http` or `https` as well, and add it to `reads` as `protocol`.

If it writes a port after the address, as in `203.0.113.7:4711`, add `allowPort: true` to the proxy. If it is the outermost one, facing the internet, add [`edge: true`](../reference/settings.md#edge), so that hopwalk refuses private addresses from it.

A header is safe only if the proxy overwrites it on every request. If the documentation doesn't say so, send a made-up one and look at what arrives. A proxy that adds to `X-Forwarded-For` is best read with `forwardedFor`, even when it also sends a header like `X-Real-IP`.

These hosts and CDNs say in their documentation what they send:

| Host or CDN                                                                                                                                  | `reads`                          |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| [Akamai](https://techdocs.akamai.com/property-mgr/docs/origin-server)                                                                        | `{ header: "true-client-ip" }`   |
| [DigitalOcean App Platform](https://docs.digitalocean.com/support/where-can-i-find-the-client-ip-address-of-a-request-connecting-to-my-app/) | `{ header: "do-connecting-ip" }` |
| [Fly.io](https://docs.fly.io/networking/request-headers)                                                                                     | `{ forwardedFor: 2 }`            |
| [Heroku](https://devcenter.heroku.com/articles/http-routing#heroku-headers)                                                                  | `{ forwardedFor: 1 }`            |
| [Railway](https://docs.railway.com/networking/public-networking/specs-and-limits)                                                            | `{ header: "x-real-ip" }`        |

Akamai sends its header only after you turn on "Send True Client IP Header". Leave "Allow Clients To Set True Client IP Header" off, or visitors can write it themselves. DigitalOcean doesn't say whether it replaces a header that the visitor sent, so check that with a made-up one before you rely on the address.

Railway and Fly.io publish no addresses for `trust`. Log the address that a few requests come from, and trust the whole [private range](../reference/settings.md#specialranges) that it belongs to, because the single address can change. Both also have a private network, over which your other services can reach the app and write the header themselves:

- Railway's staff say that its edge [overwrites `X-Real-IP` on every request](https://station.railway.com/questions/need-authoritative-client-ip-proxy-tru-090eac86), as it works today and not as a promise. A request over [the private network](https://docs.railway.com/networking/private-networking) skips the edge, so leave the address `WEAK`. If Cloudflare stands in front of Railway, don't add it to `proxies`. The edge already takes the visitor's address from Cloudflare, though the staff confirm that only for requests that Cloudflare sends over IPv4, so compare the result with an address you know.
- On Fly.io, let the app listen on `0.0.0.0` and not on `::`. The private network uses only IPv6, so the app is then [reachable only through Fly's proxy](https://community.fly.io/t/security-guidance-verifying-fly-proxy-socket-peers-and-forwarded-headers/28891).

If none of this fits, [write a proxy](../guides/write-a-proxy.md) with your own code.
