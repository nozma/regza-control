#!/usr/bin/env node
// Disable the HAP dependency's packet tracing before it is loaded.
delete process.env.DEBUG;
// dnssd may print interface addresses when multicast is unavailable.
console.log = console.warn = console.error = () => {};
import { parse } from "./commands";
import { execute } from "./controller";
import { RegzaError } from "./error";
import { connect, pair, probe } from "./pairing";

let writing = false;
const args = process.argv.slice(2);

function finish(data: object, code: number) {
  process.stdout.write(JSON.stringify(data) + "\n", () => process.exit(code));
}

function fail(error: unknown) {
  if (writing && !(error instanceof RegzaError && error.code === "rejected")) {
    return finish({ outcome: "unknown" }, 2);
  }
  const unavailable = ["EHOSTUNREACH", "ENETUNREACH", "EPERM", "EACCES", "EHOSTDOWN"]
    .includes((error as NodeJS.ErrnoException)?.code ?? "");
  const code = error instanceof RegzaError ? error.code :
    unavailable ? "network_unavailable" : "connection_failed";
  finish({ outcome: "error", error: code }, 1);
}

async function main() {
  if (args.length === 1 && args[0] === "discover") return probe();
  if (args.length === 1 && args[0] === "pair") return pair();
  const command = parse(args);
  const client = await connect();
  try {
    return await execute(client, command, () => { writing = true; });
  } finally {
    await client.close().catch(() => {});
  }
}

process.once("uncaughtException", fail);
setTimeout(() => fail(new RegzaError("timeout")), args[0] === "pair" ? 155_000 : 18_000).unref();
main().then(result => finish(result, result.outcome === "unknown" ? 2 : 0)).catch(fail);
