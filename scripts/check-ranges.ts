// Compares the lists in packages/ranges-*/ with the ones the vendors publish, and fails when one differs.
// With --write it takes over the new list instead, and fails only when one can't be read or looks wrong.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import {
  awsCloudfrontRanges,
  awsCloudfrontRangesAsOf,
} from "../packages/ranges-aws-cloudfront/src/index.ts";
import {
  azureFrontDoorRanges,
  azureFrontDoorRangesAsOf,
} from "../packages/ranges-azure-front-door/src/index.ts";
import { cloudflareRanges, cloudflareRangesAsOf } from "../packages/ranges-cloudflare/src/index.ts";
import { fastlyRanges, fastlyRangesAsOf } from "../packages/ranges-fastly/src/index.ts";

// Node loads our TypeScript as it is, but doesn't find `ip-parse.ts` for an import of `ip-parse.js`.
registerHooks({
  resolve: (specifier, context, next) => next(specifier.replace(/^(\..*)\.js$/, "$1.ts"), context),
});
const { replaceableRanges } = await import("../packages/hopwalk/src/index.ts");

async function download(url: string, milliseconds = 10_000): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(milliseconds) });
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

async function azureFrontDoor(): Promise<string[]> {
  // Each issue of the list is a file with a name and an address of its own, which only this page tells.
  const page = "https://www.microsoft.com/en-us/download/details.aspx?id=56519";
  // Microsoft lets a program wait for it, and the list has the ranges of all of Azure.
  const timeout = 60_000;
  const issue = /https:\/\/download\.microsoft\.com\/[^"]+\/ServiceTags_Public_\d+\.json/;
  const file = issue.exec(await (await download(page, timeout)).text())?.[0];
  if (file === undefined) throw new Error(`${page} has no link to the list`);
  const { values } = (await (await download(file, timeout)).json()) as {
    values: { name: string; properties: { addressPrefixes: string[] } }[];
  };
  const tag = values.find(({ name }) => name === "AzureFrontDoor.Backend");
  if (tag === undefined) throw new Error(`${file} has no AzureFrontDoor.Backend`);
  return tag.properties.addressPrefixes;
}

interface List {
  readonly vendor: string;
  /** Its folder in `packages/`. */
  readonly folder: string;
  readonly copy: readonly string[];
  readonly asOf: string;
  published(): Promise<string[]>;
}

const lists: readonly List[] = [
  {
    vendor: "Cloudflare",
    folder: "ranges-cloudflare",
    copy: cloudflareRanges,
    asOf: cloudflareRangesAsOf,
    published: cloudflare,
  },
  {
    vendor: "AWS CloudFront",
    folder: "ranges-aws-cloudfront",
    copy: awsCloudfrontRanges,
    asOf: awsCloudfrontRangesAsOf,
    published: awsCloudfront,
  },
  {
    vendor: "Fastly",
    folder: "ranges-fastly",
    copy: fastlyRanges,
    asOf: fastlyRangesAsOf,
    published: fastly,
  },
  {
    vendor: "Azure Front Door",
    folder: "ranges-azure-front-door",
    copy: azureFrontDoorRanges,
    asOf: azureFrontDoorRangesAsOf,
    published: azureFrontDoor,
  },
];

const today = new Date().toISOString().slice(0, 10);

/**
 * Downloads a list, and refuses one that an app wouldn't take in place of our copy either. An app
 * compares only the addresses, and a few large ranges can hold most of them.
 */
async function read({ published, copy }: List): Promise<readonly string[]> {
  const ranges = [...new Set(await published())];
  const result = replaceableRanges(copy).replace(ranges);
  if (!result.replaced) throw new Error(result.message);
  if (ranges.length < copy.length * 0.75)
    throw new Error(`It has only ${ranges.length} ranges, and our copy has ${copy.length}.`);
  // Its text ends up in our source. A line that was cut off can also be a single address.
  const other = ranges.find((range) => !/^[0-9a-f.:]+\/\d{1,3}$/.test(range));
  if (other !== undefined) throw new Error(`${JSON.stringify(other)} is not a range`);
  return ranges;
}

const inRepository = (path: string) => new URL(`../${path}`, import.meta.url);

/** The text of a file with each pattern replaced. */
async function edited(
  path: string,
  changes: readonly (readonly [RegExp, string])[],
): Promise<string> {
  let text = await readFile(inRepository(path), "utf8");
  for (const [pattern, replacement] of changes) {
    if (!pattern.test(text)) throw new Error(`${path} has nothing that matches ${pattern}`);
    text = text.replace(pattern, () => replacement);
  }
  return text;
}

/** pnpm knows a note that it has released by its name, so each one needs a name of its own. */
function newNote(name: string): string {
  let path = `.changeset/${name}.md`;
  for (let n = 2; existsSync(inRepository(path)); n++) path = `.changeset/${name}-${n}.md`;
  return path;
}

/** Puts the new list, its date and its length into the package, and writes the change note. */
async function update(
  { vendor, folder, copy }: List,
  added: readonly string[],
  removed: readonly string[],
): Promise<void> {
  const ranges = [...copy.filter((range) => !removed.includes(range)), ...added];
  const inOrder = [false, true].flatMap((isV6) => ranges.filter((r) => r.includes(":") === isV6));
  const source = `packages/${folder}/src/index.ts`;
  const newSource = await edited(source, [
    [/(?<=RangesAsOf = ")[^"]+/, today],
    [/(?<=Ranges = \[\n)[^\]]+/, inOrder.map((range) => `  "${range}",\n`).join("")],
  ]);
  const test = `packages/${folder}/src/index.test.ts`;
  const newTest = await edited(test, [[/(?<=toHaveLength\()\d+/, String(ranges.length)]]);
  const changes = [["Added", added] as const, ["Removed", removed] as const].flatMap(
    ([what, list]) => (list.length === 0 ? [] : `${what}: ${list.join(", ")}.`),
  );
  // The note first, because a new list without one would never be released.
  await writeFile(
    inRepository(newNote(`${folder}-${today}`)),
    `---\n"@hopwalk/${folder}": patch\n---\n\nThe list is ${vendor}'s of ${today}. ${changes.join(" ")}\n`,
  );
  await writeFile(inRepository(source), newSource);
  await writeFile(inRepository(test), newTest);
}

const writes = process.argv.includes("--write");
for (const list of lists) {
  const { vendor, copy, asOf } = list;
  try {
    const current = await read(list);
    const added = current.filter((range) => !copy.includes(range));
    const removed = copy.filter((range) => !current.includes(range));
    if (added.length === 0 && removed.length === 0) {
      console.log(`${vendor}: the copy of ${asOf} matches.`);
      continue;
    }
    const changes = `${vendor}: the list changed since ${asOf}. Added: ${added.join(", ") || "none"}. Removed: ${removed.join(", ") || "none"}.`;
    if (writes) {
      await update(list, added, removed);
      console.log(changes);
      continue;
    }
    console.error(`${changes} Run this again with --write to take it over.`);
  } catch (error) {
    console.error(
      `${vendor}: the list was not compared. ${error instanceof Error ? error.message : error}`,
    );
  }
  process.exitCode = 1;
}
