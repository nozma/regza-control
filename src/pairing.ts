import { isIPv4 } from "node:net";
import { HttpClient, IPDiscovery, type HapServiceIp, type PairingData } from "hap-controller";
import { loadPairing, requestCode, savePairing } from "./keychain";
import { RegzaError } from "./error";

type Candidate = Pick<HapServiceIp, "ci" | "id" | "md" | "name">;

export function matchesTV(device: Candidate, pairedId?: string) {
  if (device.ci !== 31 || !device.id) return false;
  if (pairedId) return device.id.toUpperCase() === pairedId.toUpperCase();
  return /24V35N|REGZA/i.test(device.md + " " + device.name);
}

async function discover(data?: PairingData | null) {
  const id = data && Buffer.from(data.AccessoryPairingID, "hex").toString();
  const browser = new IPDiscovery();
  try {
    const devices = await new Promise<HapServiceIp[]>((resolve, reject) => {
      function candidates() {
        return browser.list().filter(tv => matchesTV(tv, id ?? undefined));
      }
      // Wait for other candidates on first use. Only a known pairing may return early.
      const deadline = setTimeout(() => resolve(candidates()), 4500);
      browser.on("error", () => { clearTimeout(deadline); reject(new RegzaError("no_tv")); });
      browser.on("serviceUp", () => {
        if (id && candidates().length) {
          clearTimeout(deadline);
          resolve(candidates());
        }
      });
      browser.start();
    });
    if (!devices.length) throw new RegzaError("no_tv");
    if (devices.length > 1) throw new RegzaError("multiple_tvs");
    const tv = devices[0];
    const address = tv.allAddresses.find(isIPv4) ?? tv.address;
    const client = new HttpClient(tv.id, address, tv.port, data ?? undefined,
      { usePersistentConnections: true });
    return { client, available: tv.availableToPair, method: await browser.getPairMethod(tv) };
  } finally {
    browser.stop();
  }
}

export async function probe() {
  const { client, available } = await discover();
  await client.close();
  return { outcome: "found", availableToPair: available };
}

export async function pair() {
  if (loadPairing()) throw new RegzaError("already_paired");
  const { client, available, method } = await discover();
  try {
    if (!available) throw new RegzaError("pairing_unavailable");
    const session = await client.startPairing(method);
    await client.finishPairing(session, requestCode());
    const data = client.getLongTermData();
    if (!data) throw new RegzaError("pairing_save_failed");
    savePairing(data);
    return { outcome: "paired" };
  } catch (e) {
    if (e instanceof RegzaError) throw e;
    throw new RegzaError("pairing_failed");
  } finally {
    await client.close();
  }
}

export async function connect() {
  const data = loadPairing();
  if (!data) throw new RegzaError("not_paired");
  return (await discover(data)).client;
}
