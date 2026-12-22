# Keep a CDN's list up to date

When a CDN uses a new range and your list doesn't have it yet, hopwalk refuses the visitors who come through it, and [a redirect to `https`](http-or-https.md) can send them in a circle. Cloudflare's ranges [do not change frequently](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/), and Fastly [announces a change in advance](https://www.fastly.com/documentation/reference/api/utils/public-ip-list/), so for these two it is enough to update the package now and then. AWS changes the list for CloudFront several times a year, so update that package often, or let your app fetch the list itself.

It is more serious if you made the CDN optional with `required: false`, because you then get [the CDN's address instead of the visitor's](../reference/settings.md#options-of-every-proxy). With CloudFront nothing warns you, and straight to your app or behind a load balancer with `exclusive`, that address is even `STRONG`. So leave CloudFront required unless your app fetches the list.

`replaceableRanges` makes a set whose list you can replace while your app runs. hopwalk never downloads anything by itself, so that part is your own code:

```ts
import { Assurance, Hopwalk, replaceableRanges } from "hopwalk";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";

const ranges = replaceableRanges(cloudflareRanges);

const hopwalk = new Hopwalk({
  proxies: [cloudflare({ trust: ranges })],
  minimumAssurance: Assurance.WEAK,
});

async function download() {
  const pages = ["https://www.cloudflare.com/ips-v4", "https://www.cloudflare.com/ips-v6"];
  const texts = await Promise.all(
    pages.map(async (page) => {
      const response = await fetch(page, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`${page} answered ${response.status}`);
      return response.text();
    }),
  );
  return texts.flatMap((text) => text.split(/\s+/));
}

async function refresh() {
  try {
    const result = ranges.replace(await download());
    if (!result.replaced) console.error("Cloudflare's new list was refused:", result.message);
  } catch (error) {
    console.error("Cloudflare's list could not be read:", error);
  }
}

void refresh();
setInterval(refresh, 24 * 60 * 60 * 1000).unref();
```

Your app starts with the list from the package, so it never waits for Cloudflare. After `replace`, the next request is checked against the new list.

A download can go wrong, so `replace` looks at the new list first. If it is empty, an error page, another vendor's list or has lost more than a quarter of its addresses, the old list stays and `message` says why. A smaller loss is taken, since vendors do give up ranges. If a line was only cut off, the visitors who come through it get no address until the next download. Look out for these two lines in your log, because nothing else tells you that the list is getting old. If the vendor really did give up a large part of its addresses, update the package.

For CloudFront, give `awsCloudfrontRanges` to `replaceableRanges`, change the name in the two log lines, and use this `download`:

```ts
interface AwsRanges {
  readonly prefixes: readonly { ip_prefix: string; service: string }[];
  readonly ipv6_prefixes: readonly { ipv6_prefix: string; service: string }[];
}

export async function download() {
  const response = await fetch("https://ip-ranges.amazonaws.com/ip-ranges.json", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`AWS answered ${response.status}`);
  const { prefixes, ipv6_prefixes } = (await response.json()) as AwsRanges;
  const isCloudFront = ({ service }: { service: string }) => service === "CLOUDFRONT_ORIGIN_FACING";
  return [
    ...prefixes.filter(isCloudFront).map((range) => range.ip_prefix),
    ...ipv6_prefixes.filter(isCloudFront).map((range) => range.ipv6_prefix),
  ];
}
```

Take exactly this `service`. AWS also has one called `CLOUDFRONT`, with many more addresses, and hopwalk can't tell that they aren't the ones you meant.

And this one is for Fastly, with `fastlyRanges`:

```ts
interface FastlyRanges {
  readonly addresses: readonly string[];
  readonly ipv6_addresses: readonly string[];
}

export async function download() {
  const response = await fetch("https://api.fastly.com/public-ip-list", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Fastly answered ${response.status}`);
  const { addresses, ipv6_addresses } = (await response.json()) as FastlyRanges;
  return [...addresses, ...ipv6_addresses];
}
```

AWS Lambda [freezes your app between requests](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html), and a timer with it, so update the package there.

A new list doesn't make the address stronger. It stays `WEAK`, because all customers of the CDN share its ranges. If your CDN can send a secret with every request, [a `credential`](../reference/settings.md#credential) needs no list at all.

This is made for a vendor's list. For proxies of your own, trust their network, which stays the same when a machine is replaced.
