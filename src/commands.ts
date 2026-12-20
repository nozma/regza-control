import { RegzaError } from "./error";

export const keys = {
  rewind: 0, forward: 1, next: 2, previous: 3, up: 4, down: 5, left: 6, right: 7,
  select: 8, back: 9, exit: 10, "play-pause": 11, info: 15,
} as const;

export type Command =
  | { action: "status" }
  | { action: "power" | "mute", value: boolean }
  | { action: "volume" | "key", value: number }
  | { action: "input", value: string };

export function parse(args: string[]): Command {
  const [action, value] = args;
  if (args.length === 1 && action === "status") return { action };
  if (args.length !== 2) throw new RegzaError("invalid_command");
  if ((action === "power" || action === "mute") && ["on", "off"].includes(value)) {
    return { action, value: value === "on" };
  }
  if (action === "volume" && /^(0|[1-9]\d?|100)$/.test(value)) {
    return { action, value: Number(value) };
  }
  if (action === "key" && Object.hasOwn(keys, value)) {
    return { action, value: keys[value as keyof typeof keys] };
  }
  if (action === "input" && /^(hdmi[1-9]|tv|av|airplay)$/.test(value)) {
    return { action, value };
  }
  throw new RegzaError("invalid_command");
}
