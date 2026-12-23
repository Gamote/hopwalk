# Keep a CDN's list up to date

When a CDN uses a new range and your list doesn't have it yet, hopwalk refuses the visitors who come through it, and [a redirect to `https`](http-or-https.md) can send them in a circle. Cloudflare's ranges [do not change frequently](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/), and Fastly [announces a change in advance](https://www.fastly.com/documentation/reference/api/utils/public-ip-list/), so for these two it is enough to update the package now and then. AWS changes the list for CloudFront several times a year, and the ranges of Azure Front Door [change regularly](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security#ip-address-filtering), so update those packages often, or let your app fetch the list itself.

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

A download can go wrong, so `replace` looks at the new list first. If it is empty, an error page, another vendor's list or has lost more than a quarter of its addresses or of its ranges, the old list stays and `message` says why. A smaller loss is taken, since vendors do give up ranges. If a line was only cut off, the visitors who come through it get no address until the next download.

hopwalk only returns this `message` and doesn't log it, so your app has to, as `refresh` does here. Look out for both lines that `refresh` writes to your log, because nothing else tells you that the list is getting old.

A vendor may really change that much at once. `replace` then refuses the new list every time, until you start your app with it. So look at the vendor's page first, to see whether the change is real. If it is, write the new list into your code, as `replaceableRanges(newList)` in place of the list from the package, or update the package once it has the new list. Later downloads work again after that. Don't let your app download this first list when it starts, because hopwalk has nothing to compare it with.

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

For Azure Front Door, with `azureFrontDoorRanges`, it takes two steps. Microsoft puts the ranges of all of Azure into one file of a few megabytes, and each issue has an address of its own, which you find on [the download page](https://www.microsoft.com/en-us/download/details.aspx?id=56519):

```ts
interface AzureRanges {
  readonly values: readonly {
    readonly name: string;
    readonly properties: { readonly addressPrefixes: readonly string[] };
  }[];
}

async function get(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

export async function download() {
  const page = await get("https://www.microsoft.com/en-us/download/details.aspx?id=56519");
  const link = /https:\/\/download\.microsoft\.com\/[^"]+\/ServiceTags_Public_\d+\.json/;
  const file = link.exec(await page.text())?.[0];
  if (file === undefined) throw new Error("Microsoft's page has no link to the list");
  const { values } = (await (await get(file)).json()) as AzureRanges;
  const frontDoor = values.find(({ name }) => name === "AzureFrontDoor.Backend");
  return frontDoor?.properties.addressPrefixes ?? [];
}
```

The timeout is longer than in the other examples, because Microsoft lets a program wait for this page. Once a day is often enough, because Azure doesn't use a new range [for at least one week](https://learn.microsoft.com/en-us/azure/virtual-network/service-tags-overview).

AWS Lambda [freezes your app between requests](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html), and a timer with it, so update the package there.

A new list doesn't make the address stronger. It stays `WEAK`, because all customers of the CDN share its ranges. If your CDN can send a secret with every request, [`secretHeader`](../reference/settings.md#secretheader) needs no list at all.

This is made for a vendor's list. For proxies of your own, trust their network, which stays the same when a machine is replaced.
