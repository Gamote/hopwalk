import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import { type AnyProxy, Assurance, ConnectionKind, Hopwalk, ipRanges, oneOf, proxy } from "hopwalk";
import { describe, expect, it, vi } from "vitest";

// Random settings, and random routes through them. Each request is written by the proxies on its route,
// so the test knows who the visitor is and which proxies were used, and needs no second walk.

const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const VISITOR = "203.0.113.7";
const FAKED = "192.0.2.1";

/** Random numbers that are the same on every run (mulberry32). */
function numbers(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (part: number) => next() < part,
    below: (limit: number) => Math.floor(next() * limit),
  };
}

/** One proxy that exists: what it is called, where it connects from, and what it writes. */
interface Machine {
  readonly name: string;
  readonly address: string;
  /** A header of its own, which it overwrites; without one it adds to a list. */
  readonly header: string | undefined;
  /** Whether that list is `Forwarded` instead of X-Forwarded-For. */
  readonly forwards: boolean;
  /** The header in which it writes the name that it was asked for; it then sends another Host on. */
  readonly names: string | undefined;
  /** Whether the app says that nothing else has these addresses. */
  readonly exclusive: boolean;
  /** How many of them the request passes, one behind the other; undefined for one that doesn't repeat. */
  readonly repeats: number | undefined;
}
interface Place {
  /** One machine, or for a `oneOf` those of each member, nearest the app first. */
  readonly members: readonly (readonly Machine[])[];
  readonly required: boolean;
  /** The machines that the request comes through here: those of one member, only its first ones, or none. */
  readonly used: readonly Machine[];
  /** Whether the request came the way the settings say. */
  readonly isRight: boolean;
}

function randomPlaces(random: ReturnType<typeof numbers>): readonly Place[] {
  return Array.from({ length: 1 + random.below(4) }, (_, index) => {
    const isGroup = random.chance(0.4);
    const members = Array.from({ length: isGroup ? 2 : 1 }, (_unused, member) =>
      Array.from({ length: isGroup ? 1 + random.below(3) : 1 }, (_none, step) => {
        const name = `p${index}${member}${step}`;
        const repeats = random.chance(0.25) ? 1 + random.below(4) : undefined;
        return {
          name,
          address: `10.${index}.${member * 10 + step}.${1 + random.below(250)}`,
          header: repeats === undefined && random.chance(0.4) ? `x-${name}` : undefined,
          forwards: repeats === undefined && random.chance(0.5),
          names: random.chance(0.6)
            ? undefined
            : repeats === undefined && random.chance(0.5)
              ? `x-${name}-host`
              : "x-forwarded-host",
          exclusive: random.chance(0.5),
          repeats,
        };
      }),
    );
    const required = random.chance(0.5);
    const chosen = members[random.below(members.length)] ?? [];
    const steps = random.chance(0.9) ? chosen.length : random.below(chosen.length);
    const used = random.chance(required ? 0.85 : 0.5) ? chosen.slice(0, steps) : [];
    const isRight = used.length === 0 ? !required : used.length === chosen.length;
    return { members, required, used, isRight };
  });
}

function settingsFor(places: readonly Place[]): readonly AnyProxy[] {
  const options = ({ name, address, header, forwards, names, exclusive, repeats }: Machine) => ({
    name,
    trust: ipRanges(
      [`${address.split(".").slice(0, 3).join(".")}.0/24`],
      exclusive && repeats === undefined ? { exclusive: "only it connects" } : {},
    ),
    ...(repeats === undefined ? {} : { repeats: true }),
    ...(exclusive && repeats !== undefined
      ? { treatAsStrong: "only these proxies have an address there" }
      : {}),
    reads: {
      host: names,
      ...(header !== undefined
        ? { header, appendsForwardedFor: false as const, appendsForwarded: false as const }
        : forwards
          ? { forwarded: 1 as const, appendsForwardedFor: false as const }
          : { forwardedFor: 1 as const, appendsForwarded: false as const }),
    },
  });
  return places.map(({ members, required }, index) => {
    const [first, second] = members.map((machines) => machines.map(options));
    if (first?.[0] === undefined) throw new Error("a place without a machine");
    return second === undefined
      ? proxy({ ...first[0], required })
      : oneOf({
          name: `group${index}`,
          members: [first.map((one) => proxy(one)), second.map((one) => proxy(one))],
          required,
        });
  });
}

/** What a visitor can write to break into the entries of the proxies, each part next to any other. */
const PIECES = [
  `for=${FAKED}`,
  `for="${FAKED}`,
  ";proto=http",
  `"`,
  "\\",
  ",",
  ";",
  "for=_x",
  `by="`,
  "=",
];
const UNSAFE_HOSTS = [
  `a", for=${FAKED}`,
  `a;for=${FAKED}`,
  `a, for=${FAKED}`,
  "a\\",
  'a"',
  "x,second.example",
];
/** What a visitor asks for, and what hopwalk makes of it with these names in its settings. */
const OWN_NAMES = ["app.example", "*.teams.example", "second.example"];
const SAFE_HOSTS: readonly (readonly [string, string | undefined])[] = [
  ["app.example", "app.example"],
  ["Design.teams.example.:443", "design.teams.example"],
  ["evil.example", undefined],
];

/** The request as it arrives: the visitor makes up every header, then each proxy on the route writes. */
function send(places: readonly Place[], random: ReturnType<typeof numbers>) {
  const madeUp = [FAKED, "10.0.0.7", "127.0.0.1", "::1", VISITOR, "unknown"];
  const entries = Array.from({ length: 1 + random.below(4) }, () => madeUp[random.below(6)]);
  const pieces = Array.from({ length: random.below(6) }, () => PIECES[random.below(PIECES.length)]);
  const isUnsafe = random.chance(0.16);
  const [asked, name] = isUnsafe
    ? [UNSAFE_HOSTS[random.below(UNSAFE_HOSTS.length)] as string, undefined]
    : (SAFE_HOSTS[random.below(SAFE_HOSTS.length)] as (typeof SAFE_HOSTS)[number]);
  let host = asked;
  const headers = new Headers({
    "x-forwarded-for": entries.join(", "),
    forwarded: pieces.join(""),
    "x-forwarded-host": random.chance(0.5) ? "second.example" : "second.example, evil.example",
  });
  for (const { header, names } of places.flatMap(({ members }) => members.flat())) {
    if (header !== undefined) headers.set(header, FAKED);
    if (names !== undefined && names !== "x-forwarded-host") headers.set(names, "second.example");
  }
  // Some proxies add their name after the visitor's, and others write it in its place.
  const addsName = random.chance(0.3);
  if (!addsName) headers.delete("x-forwarded-host");
  let address = VISITOR;
  for (const machine of places.flatMap(({ used }) => used).reverse()) {
    for (let time = 0; time < (machine.repeats ?? 1); time++) {
      const q = random.chance(0.5) ? `"` : "";
      // Some proxies copy Host as it came.
      const entry = `for=${q}${address}${q};host=${q}${host}${q};proto=${address === VISITOR ? "https" : "http"}`;
      if (machine.header !== undefined) headers.set(machine.header, address);
      else if (machine.forwards) headers.append("forwarded", entry);
      else headers.append("x-forwarded-for", address);
      address = machine.address;
      if (machine.names === "x-forwarded-host") headers.append(machine.names, host);
      else if (machine.names !== undefined) headers.set(machine.names, host);
      // The settings can't be right for one that copies an unsafe Host into Forwarded and sends another on.
      if (machine.names !== undefined && !isUnsafe) host = `${machine.name}.internal`;
    }
  }
  headers.set("host", host);
  return { connection: { kind: ConnectionKind.TCP, address }, headers, name, isUnsafe, addsName };
}

describe("random routes through random settings", () => {
  it("give the visitor and the name that they asked for when every required proxy was used, and otherwise nobody and an anomaly", () => {
    const random = numbers(20261222);
    const onWarning = vi.fn();
    let answered = 0;
    let blocked = 0;
    for (let round = 0; round < 3000; round++) {
      const places = randomPlaces(random);
      const hopwalk = new Hopwalk({ proxies: settingsFor(places), hosts: OWN_NAMES, onWarning });
      const request = send(places, random);
      const who = hopwalk.resolve(request);
      const client = who.clientWith({ minimumAssurance: Assurance.WEAK });
      const codes = who.anomalies.map(({ code }) => code);
      const route = JSON.stringify(places);

      const machines = places.flatMap(({ used }) => used);
      // Nobody can tell where an entry ends when Host may have ended one.
      const isBlocked =
        request.isUnsafe &&
        machines.some(({ header, forwards }) => header === undefined && forwards);
      const complete = places.every(({ isRight }) => isRight);
      expect(client?.ip, route).toBe(complete && !isBlocked ? VISITOR : undefined);
      expect(who.client?.ip, route).not.toBe(FAKED);
      expect([request.name, undefined], route).toContain(who.host);
      if (isBlocked) {
        blocked += 1;
        continue;
      }
      expect(codes.includes("REQUIRED_PROXY_NOT_TRUSTED"), route).toBe(!complete);
      if (client === undefined) continue;

      answered += 1;
      const saysName = machines.findLast(
        ({ names, header, forwards }) => names !== undefined || (header === undefined && forwards),
      );
      // Nobody can tell which name the proxy added and which one the visitor wrote.
      const isLost = request.addsName && saysName?.names === "x-forwarded-host";
      expect(who.host, route).toBe(isLost ? undefined : request.name);
      expect(client.via, route).toBe(machines.at(-1)?.name ?? "connection");
      const last = machines.at(-1);
      const saysProtocol = last?.header === undefined && last?.forwards === true;
      expect(who.protocol, route).toBe(saysProtocol ? "https" : undefined);
      const strength = machines.every(({ exclusive }) => exclusive) ? "STRONG" : "WEAK";
      expect(client.assurance, route).toBe(strength);
      const ways = hopwalk.describeSettings().split("can come via: ")[1]?.split("\n")[0];
      expect(ways, route).toMatch(new RegExp(`${client.via} \\([^)]*${strength}`));
      expect(who.stoppedAt === undefined, route).toBe(places.at(-1)?.used.length !== 0);
    }
    expect(answered).toBeGreaterThan(500);
    expect(blocked).toBeGreaterThan(100);
    // The settings are right, so nothing that a visitor makes up may say otherwise.
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("give the same as settings without the optional proxies that weren't used", () => {
    const random = numbers(7);
    const ranges = ["10.10.0.0/16", "10.0.0.0/8", "127.0.0.1", "172.64.0.0/13"];
    const senders = ["10.10.3.21", "10.99.0.1", "127.0.0.1", "172.68.4.9", VISITOR, FAKED];
    const pick = (list: readonly string[]) => list[random.below(list.length)] as string;
    let compared = 0;
    for (let round = 0; round < 3000; round++) {
      // The ranges overlap, and nothing on the way is honest.
      const proxies = Array.from({ length: 2 + random.below(3) }, (_, index) =>
        proxy({
          name: `p${index}`,
          trust: [pick(ranges)],
          reads: { forwardedFor: 1 },
          required: random.chance(0.4),
        }),
      );
      const sent = Array.from({ length: random.below(5) }, () => pick(senders));
      const request = {
        connection: { kind: ConnectionKind.TCP, address: pick(senders) },
        headers: new Headers(sent.length === 0 ? {} : { "x-forwarded-for": sent.join(", ") }),
      };
      const resolve = (list: readonly AnyProxy[]) =>
        new Hopwalk({ proxies: list, onWarning: () => undefined }).resolve(request);
      const who = resolve(proxies);
      const passedBy = who.fullyTrusted ? who.proxies : who.proxies.slice(0, -1);
      const unused: readonly string[] = passedBy
        .filter(({ status }) => status === "NOT_TRUSTED")
        .map(({ name }) => name);
      if (unused.length === 0) continue;

      compared += 1;
      const without = resolve(proxies.filter((_, index) => !unused.includes(`p${index}`)));
      const seen = ({ client, fullyTrusted, anomalies }: typeof who) => ({
        client,
        fullyTrusted,
        anomalies,
      });
      expect(seen(who), JSON.stringify([who.proxies, sent])).toEqual(seen(without));
    }
    expect(compared).toBeGreaterThan(1000);
  });
});

describe("the key of a rate limit, on random ways in", () => {
  it("is the visitor's network, or that of an address nobody can choose, also through a stranger's Worker", () => {
    const random = numbers(42);
    const people = ["203.0.113.7", "198.51.100.4", "2001:db8:1:2::7", "2001:db8:1:3::7"];
    const networks = ["203.0.113.7", "198.51.100.4", "2001:db8:1:2::/64", "2001:db8:1:3::/64"];
    const madeUp = [FAKED, "192.0.2.99", "2001:db8:bad::1", "10.10.0.7", "172.68.4.9", "unknown"];
    const seen = { visitor: 0, connection: 0 };
    for (let round = 0; round < 6000; round++) {
      const person = random.below(people.length);
      const pick = () => madeUp[random.below(madeUp.length)] as string;
      const repeats = random.chance(0.3);
      const hasBalancer = random.chance(0.8);
      const optional = random.chance(0.3);
      const hopwalk = new Hopwalk({
        proxies: [
          ...(hasBalancer ? [awsAlb({ trust: ["10.10.0.0/16"], repeats })] : []),
          cloudflare({
            trust: cloudflareRanges,
            workerZones: ["own.example"],
            required: !optional,
          }),
        ],
        minimumAssurance: Assurance.WEAK,
        onWarning: () => {},
      });

      // What the sender writes, before any proxy does.
      const headers = new Headers();
      const names = ["x-forwarded-for", "cf-connecting-ip", "true-client-ip", "x-real-ip"];
      for (const name of names) if (random.chance(0.5)) headers.set(name, pick());
      let address = people[person] as string;
      const viaCloudflare = random.chance(0.7);
      const viaBalancer = hasBalancer && random.chance(0.85);
      const worker = viaCloudflare && random.chance(0.6) ? random.below(3) : undefined;
      const isStranger = worker === 0 || worker === 1;
      if (viaCloudflare) {
        if (isStranger) {
          // It writes each header but its own name, and leaves some out.
          headers.set("cf-worker", worker === 0 ? "stranger.example" : "own.example.evil.example");
          if (random.chance(0.8)) headers.set("cf-connecting-ip", pick());
        } else {
          headers.append("x-forwarded-for", address);
          headers.set("cf-connecting-ip", address);
          if (worker === 2) headers.set("cf-worker", "own.example");
        }
        address = "172.68.4.9";
      }
      if (viaBalancer) {
        for (let time = repeats ? 1 + random.below(3) : 1; time > 0; time--) {
          headers.append("x-forwarded-for", address);
          address = `10.10.3.${time}`;
        }
      }

      const key = hopwalk.resolve({ connection: tcp(address), headers }).rateLimitKey();
      const route = JSON.stringify([[...headers], { address, hasBalancer, optional, repeats }]);
      // Cloudflare connects for everyone, and what a stranger's Worker writes is worth nothing.
      const isAnyone = viaCloudflare && (isStranger || (hasBalancer && !viaBalancer));
      expect(key, route).toBe(isAnyone ? address : networks[person]);
      seen[isAnyone ? "connection" : "visitor"] += 1;
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(1000);
  });
});
