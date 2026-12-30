/**
 * `URL.origin` is the string "null" for file: and custom schemes, which would make
 * every one of them look the same, so those are compared as `scheme://host`.
 */
export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.origin !== 'null' ? parsed.origin : `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function createOriginCheck(allowedOrigins: string[]): (url: string | undefined) => boolean {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) {
    throw new TypeError(
      "setupPrintPreview: `allowedOrigins` must list the origins of your app, e.g. ['https://app.example.com']. " +
        "Use 'file://' for pages loaded with loadFile().",
    );
  }
  const allowed = new Set(
    allowedOrigins.map((entry) => {
      const origin = originOf(entry);
      if (!origin) throw new TypeError(`setupPrintPreview: invalid origin "${entry}".`);
      return origin;
    }),
  );
  return (url) => {
    const origin = url ? originOf(url) : null;
    return origin !== null && allowed.has(origin);
  };
}
