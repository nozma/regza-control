import { setTimeout as wait } from "node:timers/promises";
import { Characteristic, Service, type HttpClient } from "hap-controller";
import type { Command } from "./commands";
import { RegzaError } from "./error";

type Client = Pick<HttpClient, "getAccessories" | "getCharacteristics" | "setCharacteristics">;
type ServiceInfo = Service.ServiceObject;
type Point = Characteristic.CharacteristicObject & { address: string };
type Control = Exclude<Command["action"], "status">;

function characteristic(service: ServiceInfo, code: string) {
  const uuid = Characteristic.ensureCharacteristicUuid(code);
  return service.characteristics.find(c => c.type === uuid);
}

function sourceAlias(source: ServiceInfo): string | undefined {
  const value = (code: string) => characteristic(source, code)?.value;
  if (value("D6") === 0) return;
  const type = value("DB");
  if (type === 2) return "tv";
  if (type === 4) return "av";
  // Prefer the fixed port label over a user-editable name. Never report custom labels.
  const name = String(value("23") ?? value("E3")).normalize("NFKC").replace(/\s/g, "").toLowerCase();
  if (type === 3 && /^hdmi[1-9]$/.test(name)) return name;
  if (type === 8 && name === "airplay") return name;
}

function sources(services: ServiceInfo[]) {
  const entries: [string, number][] = [];
  for (const service of services) {
    if (service.type !== Service.ensureServiceUuid("D9")) continue;
    const name = sourceAlias(service);
    const id = characteristic(service, "E6")?.value;
    if (name && typeof id === "number" && Number.isSafeInteger(id) && id >= 0) {
      entries.push([name, id]);
    }
  }
  return new Map(entries.filter(([name, id]) =>
    entries.filter(([n, i]) => n === name || i === id).length === 1));
}

async function inspect(client: Client) {
  const { accessories } = await client.getAccessories();
  const tvs = accessories.flatMap(accessory => accessory.services
    .filter(s => s.type === Service.ensureServiceUuid("D8"))
    .map(tv => ({ tv, accessory })));
  if (tvs.length !== 1) throw new RegzaError("unsupported");
  const { tv, accessory } = tvs[0];
  const { aid, services } = accessory;
  const attached = tv.linked?.length ? services.filter(s => tv.linked!.includes(s.iid)) : services;
  const speakers = attached.filter(s => s.type === Service.ensureServiceUuid("113"));
  const speaker = speakers.length === 1 ? speakers[0] : undefined;

  function point(service: ServiceInfo | undefined, code: string): Point | undefined {
    const c = service && characteristic(service, code);
    if (c && Number.isSafeInteger(c.iid) && Number.isSafeInteger(aid)) {
      return { ...c, address: aid + "." + c.iid };
    }
  }
  const points: Record<Control, Point | undefined> = {
    power: point(tv, "B0"), volume: point(speaker, "119"), mute: point(speaker, "11A"),
    input: point(tv, "E7"), key: point(tv, "E1"),
  };
  return { points, inputs: sources(attached) };
}

async function read(client: Client, points: (Point | undefined)[]) {
  const ids = points.flatMap(c => c?.perms?.includes("pr") ? [c.address] : []);
  if (!ids.length) throw new RegzaError("unsupported");
  const { characteristics } = await client.getCharacteristics(ids);
  const values = new Map<string, unknown>();
  for (const c of characteristics) {
    const id = c.aid + "." + c.iid;
    if (ids.includes(id) && !c.status && c.value != null) values.set(id, c.value);
  }
  if (!values.size) throw new RegzaError("read_failed");
  return (p?: Point) => p && values.get(p.address);
}

function flag(value: unknown) {
  if (value === 1 || value === true) return true;
  if (value === 0 || value === false) return false;
  return null;
}

function validValue(p: Point, value: number) {
  if (p.minValue != null && value < p.minValue) return false;
  if (p.maxValue != null && value > p.maxValue) return false;
  if (p.minStep && (value - (p.minValue ?? 0)) % p.minStep !== 0) return false;
  const allowed = p["valid-values"];
  return !allowed?.length || allowed.includes(value);
}

export async function execute(client: Client, command: Command, beforeWrite = () => {}) {
  const { points, inputs } = await inspect(client);
  if (command.action === "status") {
    const get = await read(client, [points.power, points.volume, points.mute, points.input]);
    const volume = get(points.volume);
    return {
      outcome: "ok",
      power: flag(get(points.power)), mute: flag(get(points.mute)),
      volume: typeof volume === "number" && Number.isInteger(volume) && volume >= 0 && volume <= 100
        ? volume : null,
      input: [...inputs].find(([, id]) => id === get(points.input))?.[0] ?? null,
      inputs: [...inputs.keys()],
    } as const;
  }

  const p = points[command.action];
  const target = command.action === "input" ? inputs.get(command.value) : Number(command.value);
  if (!p?.perms?.includes("pw") || target == null || !validValue(p, target)) {
    throw new RegzaError("unsupported");
  }
  const value = p.format === "bool" ? Boolean(target) : target;
  // A dropped response can mean the TV already acted. Never repeat a write.
  beforeWrite();
  try {
    const reply = await client.setCharacteristics({ [p.address]: value });
    const rows = reply.characteristics;
    if (!Array.isArray(rows) || rows.length !== 1 ||
        rows[0].aid + "." + rows[0].iid !== p.address) return { outcome: "unknown" } as const;
    if (rows[0].status) throw new RegzaError("rejected");
    if (command.action === "key" || !p.perms.includes("pr")) return { outcome: "accepted" } as const;
    // Audio can be temporarily muted while a new input settles.
    const delays = command.action === "input" ? [2500, 750, 1000] : [150, 400, 950, 1500];
    for (const delay of delays) {
      await wait(delay);
      const actual = (await read(client, [p]))(p);
      if (actual === target || (typeof actual === "boolean" && Number(actual) === target)) {
        return { outcome: "verified" } as const;
      }
    }
  } catch (e) {
    if (e instanceof RegzaError && e.code === "rejected") throw e;
  }
  return { outcome: "unknown" } as const;
}
