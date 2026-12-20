import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { PairingData } from "hap-controller";
import { RegzaError } from "./error";

function helper(operation: "read" | "add" | "pin", input?: string) {
  const result = spawnSync(join(__dirname, "..", "regza-keychain"), [operation], {
    input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], maxBuffer: 8192,
    timeout: operation === "pin" ? 120_000 : 10_000,
  });
  if (operation === "read" && result.status === 2) return null;
  if (operation === "pin" && result.status === 3) throw new RegzaError("cancelled");
  if (result.status !== 0) {
    throw new RegzaError(operation === "add" ? "pairing_save_failed" : "keychain_failed");
  }
  return result.stdout;
}

export function loadPairing(): PairingData | null {
  const raw = helper("read");
  if (raw === null) return null;
  try {
    const data = JSON.parse(raw);
    for (const key of ["AccessoryPairingID", "AccessoryLTPK", "iOSDevicePairingID",
      "iOSDeviceLTSK", "iOSDeviceLTPK"]) {
      if (typeof data[key] !== "string" || !/^(?:[\da-f]{2})+$/i.test(data[key])) throw Error();
    }
    return data;
  } catch {
    throw new RegzaError("keychain_failed");
  }
}

export function savePairing(data: PairingData) {
  helper("add", JSON.stringify(data));
}

export function requestCode(): string {
  const digits = helper("pin")?.normalize("NFKC").replace(/[-\s]/g, "");
  if (!digits || !/^\d{8}$/.test(digits)) throw new RegzaError("invalid_code");
  return [digits.slice(0, 3), digits.slice(3, 5), digits.slice(5)].join("-");
}
