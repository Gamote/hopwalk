// Compares the lists in packages/ranges-*/ with the ones the vendors publish, and fails when one differs.
import {
  awsCloudfrontRanges,
  awsCloudfrontRangesAsOf,
} from "../packages/ranges-aws-cloudfront/src/index.ts";
import { cloudflareRanges, cloudflareRangesAsOf } from "../packages/ranges-cloudflare/src/index.ts";
import { fastlyRanges, fastlyRangesAsOf } from "../packages/ranges-fastly/src/index.ts";

async function download(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

async function cloudflare(): Promise<string[]> {
  const pages = ["https://www.cloudflare.com/ips-v4", "https://www.cloudflare.com/ips-v6"];
  const texts = await Promise.all(pages.map(async (url) => (await download(url)).text()));
  return texts.flatMap((text) => text.split("\n").map((line) => line.trim())).filter(Boolean);
}

async function awsCloudfront(): Promise<string[]> {
  const list = (await (
    await download("https://ip-ranges.amazonaws.com/ip-ranges.json")
  ).json()) as {
    prefixes: { ip_prefix: string; service: string }[];
    ipv6_prefixes: { ipv6_prefix: string; service: string }[];
  };
  const forOrigins = ({ service }: { service: string }) => service === "CLOUDFRONT_ORIGIN_FACING";
  return [
    ...list.prefixes.filter(forOrigins).map((prefix) => prefix.ip_prefix),
    ...list.ipv6_prefixes.filter(forOrigins).map((prefix) => prefix.ipv6_prefix),
  ];
}

async function fastly(): Promise<string[]> {
  const list = (await (await download("https://api.fastly.com/public-ip-list")).json()) as {
    addresses: string[];
    ipv6_addresses: string[];
  };
  return [...list.addresses, ...list.ipv6_addresses];
}

const lists: {
  vendor: string;
  copy: readonly string[];
  asOf: string;
  published: () => Promise<string[]>;
}[] = [
  {
    vendor: "Cloudflare",
    copy: cloudflareRanges,
    asOf: cloudflareRangesAsOf,
    published: cloudflare,
  },
  {
    vendor: "AWS CloudFront",
    copy: awsCloudfrontRanges,
    asOf: awsCloudfrontRangesAsOf,
    published: awsCloudfront,
  },
  { vendor: "Fastly", copy: fastlyRanges, asOf: fastlyRangesAsOf, published: fastly },
];

for (const { vendor, copy, asOf, published } of lists) {
  try {
    const current = await published();
    const added = current.filter((range) => !copy.includes(range));
    const removed = copy.filter((range) => !current.includes(range));
    if (added.length === 0 && removed.length === 0) {
      console.log(`${vendor}: the copy of ${asOf} matches.`);
      continue;
    }
    console.error(
      `${vendor}: the list changed since ${asOf}. Added: ${added.join(", ") || "none"}. Removed: ${removed.join(", ") || "none"}. CONTRIBUTING.md says how to update the copy.`,
    );
  } catch (error) {
    console.error(`${vendor}: the list could not be read. ${error}`);
  }
  process.exitCode = 1;
}
