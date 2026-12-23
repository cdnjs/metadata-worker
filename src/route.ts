/** What a request asks for. Names are decoded, ready to use in a KV key. */
export type Route =
  | { type: "extensions" | "favicon" | "packages" | "unknown" }
  | { type: "aggregated" | "package" | "versions"; package_name: string }
  | { type: "sris"; package_name: string; version_name: string | undefined }
  | { type: "version"; package_name: string; version_name: string };

/**
 * Matches a URL-encoded pathname. Each name is decoded on its own with
 * decodeURIComponent: decodeURI leaves reserved characters such as `@` (`%40`)
 * encoded, which broke lookups of versions like `scatterjs-core@2.7.18`.
 *
 * Throws a URIError if a name holds a malformed percent escape.
 */
export function parse_route(pathname: string): Route {
  // "/packages/<name>/<resource>/<version>" is 5 parts; a 6th is too deep.
  const parts = pathname.split("/", 6);
  const [, root, name, resource, version] = parts;

  if (parts.length === 2) {
    if (root === "packages" || root === "extensions") {
      return { type: root };
    }
    return { type: root === "favicon.ico" ? "favicon" : "unknown" };
  }

  if (root !== "packages" || !name || version === "" || parts.length > 5) {
    return { type: "unknown" };
  }

  if (resource === undefined) {
    return { type: "package", package_name: decodeURIComponent(name) };
  }

  if (resource === "sris") {
    return {
      type: "sris",
      package_name: decodeURIComponent(name),
      version_name:
        version === undefined ? undefined : decodeURIComponent(version),
    };
  }

  if (resource === "versions") {
    const package_name = decodeURIComponent(name);
    return version === undefined
      ? { type: "versions", package_name }
      : {
          type: "version",
          package_name,
          version_name: decodeURIComponent(version),
        };
  }

  if (resource === "all" && version === undefined) {
    return { type: "aggregated", package_name: decodeURIComponent(name) };
  }

  return { type: "unknown" };
}
