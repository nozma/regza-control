import { test } from "node:test";
import assert from "node:assert/strict";
import { Characteristic, Service } from "hap-controller";
import { parse } from "../src/commands";
import { execute } from "../src/controller";
import { matchesTV } from "../src/pairing";

const characteristic = (type: string, iid: number, value: unknown, perms = ["pr", "pw"]) =>
  ({ type: Characteristic.ensureCharacteristicUuid(type), iid, value, perms });
const service = (type: string, iid: number, characteristics: Characteristic.CharacteristicObject[]) =>
  ({ type: Service.ensureServiceUuid(type), iid, characteristics });

function mock() {
  const services = [
    service("113", 11, [characteristic("B0", 12, 0),
      { ...characteristic("119", 13, 8), maxValue: 40 }, characteristic("11A", 14, true)]),
    { ...service("D8", 20, [characteristic("B0", 21, 1), characteristic("E7", 22, 41),
      characteristic("E1", 23, undefined, ["pw"])]), linked: [11, 30, 50] },
    service("D9", 30, [characteristic("DB", 31, 3), characteristic("E6", 32, 41),
      characteristic("23", 33, "ＨＤＭＩ １"), characteristic("E3", 34, "Private Label")]),
    service("D9", 50, [characteristic("DB", 51, 2), characteristic("E6", 52, 0)]),
    service("113", 70, [characteristic("119", 71, 72)]),
  ];
  const values = new Map(services.flatMap(s => s.characteristics.map(c => [c.iid, c.value] as const)));
  const writes: unknown[] = [];
  const client = {
    async getAccessories() { return { accessories: [{ aid: 9, services }] }; },
    async getCharacteristics(ids: string[]) {
      return { characteristics: ids.map(id => {
        const iid = Number(id.split(".")[1]);
        return { aid: 9, iid, value: values.get(iid) };
      }).reverse() };
    },
    async setCharacteristics(update: Record<string, unknown>) {
      writes.push(update);
      const [[id, value]] = Object.entries(update);
      const iid = Number(id.split(".")[1]);
      values.set(iid, value);
      return { characteristics: [{ aid: 9, iid, value }] };
    },
  };
  return { client, writes, values, services };
}

test("reject invalid commands before accessing the keychain or the network", () => {
  for (const args of [[], ["volume", "101"], ["volume", "-1"], ["volume", "8.5"],
    ["volume", " 3"], ["power", "toggle"], ["key", "constructor"], ["input", "1"],
    ["status", "extra"], ["pair", "extra"], ["mute", "yes"]]) {
    assert.throws(() => parse(args), /invalid_command/);
  }
  for (const v of ["0", "100"]) assert.deepEqual(parse(["volume", v]), {action:"volume", value:+v});
});

test("target matching requires a TV and pins a saved pairing", () => {
  const tv = { md: "24V35N", name: "Example", id: "tv-a", ci: 31 };
  assert.equal(matchesTV(tv), true);
  assert.equal(matchesTV({ ...tv, ci: 1 }), false);
  assert.equal(matchesTV(tv, "tv-b"), false);
  assert.equal(matchesTV({ ...tv, md: "other" }, "tv-a"), true);
});

test("status uses the linked speaker and TV, hiding user-defined input labels", async () => {
  const {client, writes} = mock();
  assert.deepEqual(await execute(client, parse(["status"])), {
    outcome: "ok", power: true, mute: true, volume: 8, input: "hdmi1", inputs: ["hdmi1", "tv"],
  });
  assert.deepEqual(writes, []);
});

test("partial reads do not silently become off, unmuted or a default port", async () => {
  const {client, values} = mock();
  values.delete(21); values.set(14, 2); values.set(22, 77);
  const result = await execute(client, parse(["status"]));
  assert.deepEqual(result, {
    outcome: "ok", power: null, mute: null, volume: 8, input: null, inputs: ["hdmi1", "tv"],
  });
  values.clear();
  await assert.rejects(execute(client, parse(["status"])), /read_failed/);
});

test("absolute writes check only the target and verify on readback", async () => {
  for (const [args, expected] of [
    [["power", "off"], {"9.21": 0}], [["mute", "off"], {"9.14": 0}],
    [["volume", "7"], {"9.13": 7}], [["input", "tv"], {"9.22": 0}],
  ] as const) {
    const {client, writes} = mock();
    assert.deepEqual(await execute(client, parse([...args])), { outcome: "verified" });
    assert.deepEqual(writes, [expected]);
  }
});

test("never write unknown sources, read-only properties or out-of-range volumes", async () => {
  const {client, writes, services} = mock();
  services[1].characteristics[0].perms = ["pr"];
  for (const args of [["volume", "41"], ["power", "on"], ["input", "hdmi9"]]) {
    await assert.rejects(execute(client, parse(args)), /unsupported/);
  }
  assert.equal(writes.length, 0);
});

test("key accepted is distinct from verified", async () => {
  const {client, writes} = mock();
  assert.deepEqual(await execute(client, parse(["key", "select"])), { outcome: "accepted" });
  assert.deepEqual(writes, [{"9.23": 8}]);
});

test("reject characteristic errors and never retry an uncertain write", async () => {
  const {client} = mock();
  const cmd = parse(["key", "info"]);
  await assert.rejects(execute({ ...client, setCharacteristics: async () => ({
    characteristics: [{ aid: 9, iid: 23, status: -70410 }],
  }) }, cmd), /rejected/);
  let attempts = 0;
  const res = await execute({ ...client, setCharacteristics: async () => {
    attempts++; throw Error("private network detail");
  } }, cmd);
  assert.deepEqual(res, {outcome: "unknown"});
  assert.equal(attempts, 1);
});

test("the TV's refusal to provide a fresh value leaves the result unknown", async () => {
  const {client, writes} = mock();
  const res = await execute({ ...client, getCharacteristics: async () => ({
    characteristics: [{ aid: 9, iid: 13, status: -70402 }],
  }) }, parse(["volume", "4"]));
  assert.equal(res.outcome, "unknown");
  assert.equal(writes.length, 1);
});

test("duplicate labels cannot select a port by accident", async () => {
  const {client, services, writes} = mock();
  services[3].characteristics.push(characteristic("23", 53, "HDMI1"));
  services[3].characteristics[0].value = 3;
  await assert.rejects(execute(client, parse(["input", "hdmi1"])), /unsupported/);
  assert.equal(writes.length, 0);
});
