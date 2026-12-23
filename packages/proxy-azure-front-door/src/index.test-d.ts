import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";
import {
  credential,
  type ExtraOfProxy,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  type NamesOfProxy,
  replaceableRanges,
} from "hopwalk";
import { expectTypeOf, test } from "vitest";
import { azureFrontDoor } from "./index.js";

const profileId = "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1";
const secret = credential("secret", (input) => input.headers.get("x-origin-secret") === "right");

test("every option compiles, and its name, its credential and its reason are known", () => {
  azureFrontDoor({
    trust: ["147.243.0.0/16"],
    profileId,
    required: false,
    treatAsStrong: "the gateway before the app checks our secret",
    name: "front-door",
  });
  azureFrontDoor({ trust: replaceableRanges(azureFrontDoorRanges), profileId });
  azureFrontDoor({ trust: azureFrontDoorRanges, profileId: [profileId] as readonly string[] });
  azureFrontDoor({ trust: azureFrontDoorRanges, profileId: profileId.split(",") });
  const withSecret = azureFrontDoor({ trust: [ipRanges(azureFrontDoorRanges), secret], profileId });
  expectTypeOf<NamesOfProxy<typeof withSecret>>().toEqualTypeOf<"azure-front-door">();
  expectTypeOf<
    ExtraOfProxy<typeof withSecret>["credentials"]
  >().toEqualTypeOf<"azure-front-door.secret">();
  const { stoppedAt } = new Hopwalk({ proxies: [withSecret] }).resolve({} as HopwalkInput);
  if (stoppedAt?.reason === "OTHER_PROFILE") return;
  // @ts-expect-error a misspelt reason
  if (stoppedAt?.reason === "OTHER_PROFIL") return;
});

test("the list and the ID are required", () => {
  // @ts-expect-error trust is required
  azureFrontDoor({ profileId });
  // @ts-expect-error profileId is required
  azureFrontDoor({ trust: azureFrontDoorRanges });
  // @ts-expect-error the ID from the environment, which can be missing
  azureFrontDoor({ trust: azureFrontDoorRanges, profileId: undefined as string | undefined });
  // @ts-expect-error the same in a list
  azureFrontDoor({ trust: azureFrontDoorRanges, profileId: [undefined as string | undefined] });
  // @ts-expect-error a misspelt option
  azureFrontDoor({ name: "cdn", profileId, trustt: azureFrontDoorRanges });
});
