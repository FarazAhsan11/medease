import type { ErrorEvent } from "@sentry/nextjs";

// OBS-01. An error report may say what broke and where in the code, never whose
// data was involved. Nothing is removed from a report here: a new one is built
// from a short list of fields, so a field added by an SDK update is left out
// until someone adds it. Design: `docs/error-tracking.md`.

const MAX_TEXT_LENGTH = 500;
// The patterns below get slow on very long text, so it is cut first.
const MAX_INPUT_LENGTH = 2000;
const REMOVED = "[removed]";

// Quoted words that are names in our code or schema, not someone's data.
const CODE_NAME =
  /(\((?:reading|setting) |\b(?:constraint|relation|column|table|function|policy) )(["'])(\w+)\2/g;

/** Removes anything in an error message that could be someone's data. */
export function scrubText(text: string): string {
  // Without the last word, which may be half of an email or a number.
  const input =
    text.length > MAX_INPUT_LENGTH
      ? text.slice(0, MAX_INPUT_LENGTH).replace(/\S*$/, "")
      : text;

  return (
    input
      // Error values often quote the data itself ("... is not valid JSON"), and
      // that data can hold quotes too, so cut from the first to the last one.
      .replace(CODE_NAME, "$1$3")
      .replace(/"[\s\S]*"|"[\s\S]*$/g, REMOVED)
      .replace(/`[\s\S]*`|`[\s\S]*$/g, REMOVED)
      .replace(/[“«][\s\S]*[”»]|[“«][\s\S]*$/g, REMOVED)
      .replace(/‘[\s\S]*’(?!\w)|‘[\s\S]*$/g, REMOVED)
      // An apostrophe inside a word ("couldn't") isn't a quote.
      .replace(/(?<!\w)'[\s\S]*'(?!\w)/g, REMOVED)
      // Postgres: "Key (phone)=(+92...)", "Failing row contains (...)".
      .replace(/(=|contains )\([\s\S]*\)/g, `$1(${REMOVED})`)
      .replace(/\b(?:https?|wss?|blob):\S+/g, (url) => scrubUrl(url))
      // Our own addresses without the site, and any query still left.
      .replace(/(?<![\w/:.)\]])\/[\w[][^\s"'()]*/g, (path) => scrubPath(path))
      .replace(/\?[\w.[\]-]+=\S*/g, "")
      .replace(/[^\s@<>()]+@[^\s@<>()]+/g, REMOVED)
      .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, "[id]")
      // Phone numbers, CNICs, dates of birth. Error codes are shorter.
      .replace(/\+?\d(?:[\s().:/-]*\d){6,}/g, REMOVED)
      // Tokens: long, with both letters and digits.
      .replace(/\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{20,}/gi, REMOVED)
      .slice(0, MAX_TEXT_LENGTH)
  );
}

// Our own routes are lowercase words. Anything else in a path is an id, a
// verification code or a token.
const ROUTE_WORD = /^[a-z]+(?:-[a-z]+)*$/;

/** `/patient/appointments/<uuid>?x=y` becomes `/patient/appointments/[id]`. */
export function scrubPath(path: string): string {
  const [pathname] = path.split(/[?#]/);
  return pathname
    .split("/")
    .map((part, index, parts) =>
      part === "" || (ROUTE_WORD.test(part) && parts[index - 1] !== "verify")
        ? part
        : "[id]",
    )
    .join("/");
}

/** The address without its query, and with ids in the path removed. */
export function scrubUrl(url: string): string {
  try {
    const { protocol, host, pathname } = new URL(url);
    return host ? `${protocol}//${host}${scrubPath(pathname)}` : REMOVED;
  } catch {
    return REMOVED;
  }
}

// Files from our own build keep their address, which Sentry matches to the
// source map. An inline script's "file" is the page's address.
const scrubFilename = (filename: string) =>
  /[\\/]_next[\\/]static[\\/]/.test(filename)
    ? filename.split(/[?#]/)[0]
    : /^(?:https?|blob):/.test(filename)
      ? scrubUrl(filename)
      : filename;

type Stacktrace = NonNullable<
  NonNullable<NonNullable<ErrorEvent["exception"]>["values"]>[number]
>["stacktrace"];

// No variables and no lines of code: only which function and where.
const scrubStacktrace = (stacktrace: Stacktrace): Stacktrace =>
  stacktrace && {
    frames: stacktrace.frames?.map((frame) => ({
      filename: frame.filename && scrubFilename(frame.filename),
      function: frame.function,
      module: frame.module,
      lineno: frame.lineno,
      colno: frame.colno,
      in_app: frame.in_app,
    })),
  };

// Set by our own code (`on-request-error.server.ts`) or the SDK, never from data.
const ALLOWED_TAGS = ["digest", "request_id", "route_type"];

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const userAgent = event.request?.headers?.["User-Agent"];
  const url = event.request?.url;

  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    dist: event.dist,
    // Says never to guess the person's IP address from the connection.
    sdk: event.sdk && {
      ...event.sdk,
      settings: { ...event.sdk.settings, infer_ip: "never" },
    },
    debug_meta: event.debug_meta,
    message: event.message && scrubText(event.message),
    // From a route file ("GET /patient/appointments/[id]") or an address.
    transaction: event.transaction
      ?.split(" ")
      .map((part) => (part.startsWith("/") ? scrubRoute(part) : part))
      .join(" "),
    tags: Object.fromEntries(
      ALLOWED_TAGS.flatMap((tag) =>
        event.tags?.[tag] ? [[tag, event.tags[tag]]] : [],
      ),
    ),
    request: url
      ? {
          url: scrubUrl(url),
          headers: userAgent ? { "User-Agent": userAgent } : undefined,
        }
      : undefined,
    exception: event.exception && {
      values: event.exception.values?.map((exception) => ({
        type: exception.type && scrubText(exception.type),
        value: exception.value && scrubText(exception.value),
        mechanism: exception.mechanism && {
          type: exception.mechanism.type,
          handled: exception.mechanism.handled,
        },
        stacktrace: scrubStacktrace(exception.stacktrace),
      })),
    },
  };
}

// A route file's path has its parameters as `[name]` already; keep those.
const scrubRoute = (route: string) =>
  route
    .split("/")
    .map((part) =>
      /^(?:\[[\w.]+\]|\([\w-]+\)|)$/.test(part) ? part : scrubPath(part),
    )
    .join("/");
