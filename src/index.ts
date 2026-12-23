import { captureException } from "@sentry/cloudflare";
import { WorkerEntrypoint } from "cloudflare:workers";
import { ALLOWED_EXTENSIONS } from "./constants.js";
import { parseRoute } from "./route.js";

// Workers Cache sits in front of fetch() (`cache` in cloudflare.config.ts),
// keyed on path and query string. Responses set their TTL with Cache-Control.
export default class MetadataWorker extends WorkerEntrypoint<Env> {
  // Purges this entrypoint's Workers Cache. A zone purge does not reach it.
  // RPC methods bypass the cache, and there is no HTTP route for this.
  async purge(arg: CachePurgeOptions): Promise<CachePurgeResult> {
    if (this.ctx.cache === undefined) {
      throw new Error("Workers Cache is not enabled");
    }
    return await this.ctx.cache.purge(arg);
  }

  override async fetch(request: Request): Promise<Response> {
    const { env } = this;
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error(error);
      captureException(error);
      const detail =
        env.ENV !== "production" && error instanceof Error && error.stack;
      const response = respond(detail || "something went wrong", 500);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
  }
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
  const route = parseRoute(new URL(request.url).pathname);
  switch (route.type) {
    case "extensions":
      // Changes only with a deploy.
      return cached(respond(JSON.stringify(ALLOWED_EXTENSIONS), 200), 3600);

    case "packages": {
      const names: Array<string> = [];
      for await (const { name } of listKeys(env.CDNJS_PACKAGES)) {
        names.push(name);
      }
      // New packages are not added often.
      return cached(respond(JSON.stringify(names), 200), 3600);
    }

    case "package": {
      const value = await env.CDNJS_PACKAGES.get(
        route.packageName,
        "arrayBuffer",
      );
      // The autoupdater runs about once per hour.
      return cached(
        value === null
          ? respond("metadata not found", 404)
          : respondBytes(value),
        3600,
      );
    }

    case "sris": {
      const sris: Record<string, string> = {};
      // Keys are `<package>/<version>/<file>`. Without the slash after it, the
      // version 1.1 would also list 1.10.0 and 3.0.0 would list 3.0.0-rc1.
      const prefix =
        route.versionName === undefined
          ? `${route.packageName}/`
          : `${route.packageName}/${route.versionName}/`;
      for await (const { name, metadata } of listKeys<{ sri: string }>(
        env.CDNJS_SRIS,
        prefix,
      )) {
        // The bot stores every SRI key with { sri } metadata.
        if (!metadata) {
          // Not in the error, or every key would be its own issue.
          console.warn("SRI key without metadata", { key: name });
          throw new Error("SRI key without metadata");
        }
        sris[name] = metadata.sri;
      }
      // The autoupdater runs about once per hour.
      return cached(respond(JSON.stringify(sris), 200), 3600);
    }

    case "aggregated": {
      const value = await env.CDNJS_AGGREGATED_METADATA.get(
        route.packageName,
        "arrayBuffer",
      );
      if (value === null) {
        // New packages are not added often.
        return cached(respond("metadata not found", 404), 3600);
      }
      // Changes with every new version of the package.
      return cached(respondBytes(value), 300);
    }

    case "versions": {
      const prefix = `${route.packageName}/`;
      const versions: Array<string> = [];
      for await (const { name } of listKeys(env.CDNJS_VERSIONS, prefix)) {
        versions.push(name.slice(prefix.length));
      }
      // The autoupdater runs about once per hour.
      return cached(respond(JSON.stringify(versions), 200), 3600);
    }

    case "version": {
      const key = `${route.packageName}/${route.versionName}`;
      const value = await env.CDNJS_VERSIONS.get(key, "arrayBuffer");
      if (value === null) {
        // The autoupdater runs about once per hour.
        return cached(respond(`version not found: ${key}`, 404), 3600);
      }
      // A version is immutable once in KV, so cache it for a year.
      return cached(respondBytes(value), 31_536_000);
    }

    // The answer depends only on the path. The cache does not store a 403
    // without a max-age, and each one would run the Worker.
    case "unknown":
      return cached(respond("invalid request", 403), 3600);
  }
}

function respond(body: string, status: number): Response {
  return new Response(body, { status });
}

function cached(response: Response, maxAge: number): Response {
  response.headers.set("Cache-Control", `max-age=${maxAge}`);
  return response;
}

/**
 * Responds with a KV value's bytes. A file list can be 20 MiB, so it is never
 * decoded to a string, which would hold it three times in a 128 MB isolate. Nor
 * is it streamed: a read that failed midway could leave a cut-off list cached
 * for a year.
 *
 * The bot gzips aggregated metadata, and file lists over 20 MiB of JSON because
 * a KV value holds at most 25 MiB. A gzipped value is sent as it is with
 * encodeBody "manual", so HTTP clients inflate it once. Without "manual" the
 * runtime gzips it again.
 */
function respondBytes(value: ArrayBuffer): Response {
  const [first, second] = new Uint8Array(
    value,
    0,
    Math.min(2, value.byteLength),
  );
  if (first === 0x1f && second === 0x8b) {
    return new Response(value, {
      headers: { "Content-Encoding": "gzip" },
      encodeBody: "manual",
    });
  }
  return new Response(value, {
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
  });
}

/** Every key under a prefix. KV lists at most 1000 per call. */
async function* listKeys<Metadata = unknown>(
  namespace: KVNamespace,
  prefix = "",
): AsyncGenerator<KVNamespaceListKey<Metadata>> {
  let page = await namespace.list<Metadata>({ prefix });
  yield* page.keys;
  while (!page.list_complete) {
    page = await namespace.list<Metadata>({ prefix, cursor: page.cursor });
    yield* page.keys;
  }
}
