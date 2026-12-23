import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";
import {
  type AnyProxy,
  ConfigErrorCode,
  ConnectionKind,
  credential,
  Hopwalk,
  ipRanges,
  proxy,
} from "hopwalk";
import { describe, expect, it } from "vitest";
import { azureFrontDoor } from "./index.js";

const EDGE = "147.243.0.9";
const VISITOR = "203.0.113.7";
const PROFILE = "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1";
const OTHER_PROFILE = "00000000-1111-2222-3333-444444444444";

/** What Front Door sends for a visitor who wrote an address into every header that they can write. */
const HEADERS = {
  "x-azure-clientip": "1.1.1.1",
  "x-azure-socketip": VISITOR,
  "x-azure-fdid": PROFILE,
  "x-forwarded-for": `1.1.1.1, ${VISITOR}`,
  "x-forwarded-proto": "https",
  // The app behind it is called by the name of the origin.
  host: "app.azurewebsites.net",
  "x-forwarded-host": "shop.example",
};
const HEALTH_CHECK = {
  "user-agent": "Edge Health Probe",
  "x-azure-fdid": PROFILE,
  "x-fd-healthprobe": "1",
};

function through(
  proxies: AnyProxy | readonly AnyProxy[],
  headers: Record<string, string> | Headers,
  address = EDGE,
) {
  const result = new Hopwalk({ proxies: [proxies].flat(), hosts: ["*"] }).resolve({
    connection: { kind: ConnectionKind.TCP, address },
    headers: new Headers(headers),
  });
  return {
    client: result.client,
    stoppedAt: result.stoppedAt,
    fullyTrusted: result.fullyTrusted,
    protocol: result.protocol,
    host: result.host,
    codes: result.anomalies.map((anomaly): string => anomaly.code),
  };
}

const configError = (code: string) => expect.objectContaining({ name: "HopwalkConfigError", code });

describe("azureFrontDoor", () => {
  const frontDoor = azureFrontDoor({ trust: azureFrontDoorRanges, profileId: PROFILE });

  it("reads the address that Front Door added, never the one in X-Azure-ClientIP, the protocol and the host", () => {
    expect(through(frontDoor, HEADERS)).toEqual({
      client: {
        ip: VISITOR,
        version: 4,
        via: "azure-front-door",
        assurance: "WEAK",
        infrastructure: false,
      },
      stoppedAt: undefined,
      fullyTrusted: true,
      protocol: "https",
      host: "shop.example",
      codes: [],
    });
  });

  it.each<[string, string | undefined]>([
    ["another profile's", OTHER_PROFILE],
    ["ours before another one", `${PROFILE}, ${OTHER_PROFILE}`],
    ["ours after another one", `${OTHER_PROFILE}, ${PROFILE}`],
    ["empty", ""],
    ["missing", undefined],
  ])("gives nobody when the ID is %s", (_, id) => {
    const { "x-azure-fdid": _ours, ...others } = HEADERS;
    const { client, stoppedAt } = through(
      frontDoor,
      id === undefined ? others : { ...others, "x-azure-fdid": id },
    );
    expect(client).toBeUndefined();
    expect(stoppedAt).toEqual({ proxy: "azure-front-door", reason: "OTHER_PROFILE" });
  });

  it("takes the ID in capital letters, in the settings and in the header", () => {
    const capitals = PROFILE.toUpperCase();
    const inSettings = azureFrontDoor({ trust: azureFrontDoorRanges, profileId: capitals });
    expect(through(inSettings, HEADERS).client?.ip).toBe(VISITOR);
    expect(through(frontDoor, { ...HEADERS, "x-azure-fdid": capitals }).client?.ip).toBe(VISITOR);
  });

  describe("with a list of IDs", () => {
    const moving = azureFrontDoor({
      trust: azureFrontDoorRanges,
      profileId: [OTHER_PROFILE, PROFILE.toUpperCase()],
    });

    it.each([PROFILE, PROFILE.toUpperCase(), OTHER_PROFILE])(
      "reads the address when the request has the ID %s",
      (id) => {
        const { client, codes } = through(moving, { ...HEADERS, "x-azure-fdid": id });
        expect(client).toMatchObject({ ip: VISITOR, assurance: "WEAK" });
        expect(codes).toEqual([]);
      },
    );

    it.each<[string, string[]]>([
      ["one that isn't in the list", ["99999999-1111-2222-3333-444444444444"]],
      ["both in one header", [`${PROFILE}, ${OTHER_PROFILE}`]],
      ["both, each in a header of its own", [PROFILE, OTHER_PROFILE]],
      ["the same in two headers", [PROFILE, PROFILE]],
      ["missing", []],
    ])("gives nobody when the ID is %s", (_, ids) => {
      const headers = new Headers(HEADERS);
      headers.delete("x-azure-fdid");
      for (const id of ids) headers.append("x-azure-fdid", id);
      const { client, stoppedAt } = through(moving, headers);
      expect(client).toBeUndefined();
      expect(stoppedAt).toEqual({ proxy: "azure-front-door", reason: "OTHER_PROFILE" });
    });

    it("keeps the IDs it started with when the app changes its list later", () => {
      const ids = [PROFILE];
      const started = azureFrontDoor({ trust: azureFrontDoorRanges, profileId: ids });
      ids[0] = OTHER_PROFILE;
      expect(through(started, HEADERS).client?.ip).toBe(VISITOR);
      const others = { ...HEADERS, "x-azure-fdid": OTHER_PROFILE };
      expect(through(started, others).stoppedAt?.reason).toBe("OTHER_PROFILE");
    });
  });

  it.each([
    [undefined],
    [null],
    [""],
    ["my-front-door"],
    [`0${PROFILE}`],
    [`${PROFILE} `],
    [`{${PROFILE}}`],
    [`${PROFILE},${OTHER_PROFILE}`],
    [[]],
    [["my-front-door", PROFILE]],
    [[PROFILE, ""]],
    [[PROFILE, undefined]],
    [[PROFILE, [OTHER_PROFILE]]],
    [[`${PROFILE},${OTHER_PROFILE}`]],
    [[PROFILE, ` ${OTHER_PROFILE}`]],
    [new Array(1).concat(PROFILE)],
  ])("refuses to start with %j as the profileId", (profileId) => {
    expect(() =>
      azureFrontDoor({ trust: azureFrontDoorRanges, profileId: profileId as never }),
    ).toThrow(configError(ConfigErrorCode.INVALID_OPTION));
  });

  it("needs a trust, since a stranger who knows the ID can send it", () => {
    expect(() => azureFrontDoor({ profileId: PROFILE } as never)).toThrow(
      configError(ConfigErrorCode.INVALID_TRUST),
    );
    expect(through(frontDoor, HEADERS, "198.51.100.66").codes).toEqual([
      "REQUIRED_PROXY_NOT_TRUSTED",
    ]);
  });

  it("gives a strong address with a secret beside the list, and none with a wrong one", () => {
    const withSecret = azureFrontDoor({
      trust: [
        ipRanges(azureFrontDoorRanges),
        credential("secret", (input) => input.headers.get("x-origin-secret") === "right"),
      ],
      profileId: PROFILE,
    });
    const send = (secret: string) => through(withSecret, { ...HEADERS, "x-origin-secret": secret });
    expect(send("right").client).toMatchObject({ ip: VISITOR, assurance: "STRONG" });
    expect(send("wrong").fullyTrusted).toBe(false);
    expect(send("wrong").stoppedAt?.reason).toBe("NOT_TRUSTED");
  });

  it("gives a health check's edge as infrastructure when it is the first proxy, and starts behind another one", () => {
    const { client, codes } = through(frontDoor, HEALTH_CHECK);
    expect(client).toMatchObject({ ip: EDGE, infrastructure: true });
    expect(codes).toEqual(["STARTED_AT_PROXY"]);
    const gateway = proxy({
      name: "gateway",
      trust: ["10.10.0.0/16"],
      reads: { forwardedFor: 1 },
    });
    const headers = { ...HEADERS, "x-forwarded-for": `${VISITOR}, ${EDGE}` };
    expect(through([gateway, frontDoor], headers, "10.10.3.21").client?.ip).toBe(VISITOR);
  });

  it("refuses a private address, which no visitor from the internet has", () => {
    const { client, stoppedAt } = through(frontDoor, {
      ...HEADERS,
      "x-forwarded-for": "10.200.0.4",
    });
    expect(client).toBeUndefined();
    expect(stoppedAt?.reason).toBe("REPORT_INVALID");
  });

  it("says when an optional one sent the request from a range that the list lacks", () => {
    const stale = azureFrontDoor({
      trust: azureFrontDoorRanges.filter((range) => !range.startsWith("147.243.")),
      profileId: PROFILE,
      required: false,
    });
    const { client, codes } = through(stale, HEADERS);
    expect(client?.ip).toBe(EDGE);
    expect(codes).toEqual(["HEADER_WITHOUT_ITS_PROXY"]);
    expect(through(stale, { "x-forwarded-for": "1.1.1.1" }, VISITOR)).toMatchObject({
      client: { ip: VISITOR, assurance: "STRONG" },
      codes: [],
    });
  });

  it("takes a name, and a reason why its address is strong", () => {
    const named = azureFrontDoor({
      trust: azureFrontDoorRanges,
      profileId: PROFILE,
      name: "front-door",
      treatAsStrong: "the gateway before the app checks our secret",
    });
    expect(through(named, HEADERS).client).toMatchObject({
      via: "front-door",
      assurance: "STRONG",
    });
  });
});
