export type Failure = "invalid_command" | "unsupported" | "no_tv" | "multiple_tvs" |
  "pairing_unavailable" | "already_paired" | "not_paired" | "pairing_failed" |
  "keychain_failed" | "pairing_save_failed" | "cancelled" | "invalid_code" |
  "network_unavailable" | "connection_failed" | "read_failed" | "rejected" | "timeout";

export class RegzaError extends Error {
  constructor(readonly code: Failure) { super(code); }
}
