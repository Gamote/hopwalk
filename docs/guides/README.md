# Guides

- [Limit requests](limit-requests.md): count each visitor, also over IPv6
- [Allow or block addresses](allow-or-block-addresses.md): let only some addresses in, or keep some out
- [Log addresses](log-addresses.md): what to log, and how to keep less of an address
- [http or https](http-or-https.md): find out what the visitor used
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

## Health checks

Your platform calls your app to see if it is still up. Those requests have no visitor, and often they don't come through your proxies either, so leave out their route wherever you need an address. The hook on [the page for Fastify](../frameworks/fastify.md) does that for the log. Do the same with anything else that runs on every request, such as a rate limit.
