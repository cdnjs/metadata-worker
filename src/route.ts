/** What a request asks for. Names are decoded, ready to use in a KV key. */
export type Route =
  | { type: "extensions" | "packages" | "unknown" }
  | { type: "aggregated" | "package" | "versions"; packageName: string }
  | { type: "sris"; packageName: string; versionName: string | undefined }
  | { type: "version"; packageName: string; versionName: string };

// KV throws on a key or prefix over 512 bytes. Each one is shorter than the path
// it comes from, so limiting the path is enough. It is a few bytes stricter, but
// npm allows at most 214 bytes in a name and 256 in a version.
const MAX_PATH_BYTES = 512;

/**
 * Matches a URL-encoded pathname. Each name is decoded on its own with
 * decodeURIComponent: decodeURI leaves reserved characters such as `@` (`%40`)
 * encoded, which broke lookups of versions like `scatterjs-core@2.7.18`.
 */
export function parseRoute(pathname: string): Route {
  try {
    if (byteLength(decodeURIComponent(pathname)) > MAX_PATH_BYTES) {
      return { type: "unknown" };
    }
    return matchRoute(pathname);
  } catch (error) {
    // decodeURIComponent throws on a malformed percent escape.
    if (error instanceof URIError) {
      return { type: "unknown" };
    }
    throw error;
  }
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function matchRoute(pathname: string): Route {
  // "/packages/<name>/<resource>/<version>" is 5 parts; a 6th is too deep.
  const parts = pathname.split("/", 6);
  const [, root, name, resource, version] = parts;

  if (parts.length === 2) {
    if (root === "packages" || root === "extensions") {
      return { type: root };
    }
    return { type: "unknown" };
  }

  if (root !== "packages" || !name || version === "" || parts.length > 5) {
    return { type: "unknown" };
  }

  if (resource === undefined) {
    return { type: "package", packageName: decodeURIComponent(name) };
  }

  if (resource === "sris") {
    return {
      type: "sris",
      packageName: decodeURIComponent(name),
      versionName:
        version === undefined ? undefined : decodeURIComponent(version),
    };
  }

  if (resource === "versions") {
    const packageName = decodeURIComponent(name);
    return version === undefined
      ? { type: "versions", packageName }
      : {
          type: "version",
          packageName,
          versionName: decodeURIComponent(version),
        };
  }

  if (resource === "all" && version === undefined) {
    return { type: "aggregated", packageName: decodeURIComponent(name) };
  }

  return { type: "unknown" };
}
