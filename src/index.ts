import { WorkerEntrypoint } from "cloudflare:workers";
import { Toucan } from "toucan-js";
import { ALLOWED_EXTENSIONS } from "./constants.js";
import { parse_route } from "./route.js";

// Workers Cache sits in front of fetch() (`cache` in cloudflare.config.ts),
// keyed on path and query string. Responses set their TTL with Cache-Control.
export default class extends WorkerEntrypoint<Env> {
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
    const sentry = new Toucan({
      dsn: env.SENTRY_DSN,
      request,
      context: this.ctx,
      environment: env.ENV,
      // Service token for a Sentry host behind Cloudflare Access. Both values are
      // Worker secrets.
      transportOptions: {
        headers: {
          "CF-Access-Client-ID": env.SENTRY_CLIENT_ID,
          "CF-Access-Client-Secret": env.SENTRY_CLIENT_SECRET,
        },
      },
    });
    try {
      return await handle_request(request, env);
    } catch (error) {
      sentry.captureException(error);
      const detail =
        env.ENV !== "production" && error instanceof Error && error.stack;
      return respond(detail || "something went wrong", 500);
    }
  }
}

async function handle_request(request: Request, env: Env): Promise<Response> {
  const route = parse_route(new URL(request.url).pathname);
  switch (route.type) {
    case "extensions":
      // Changes only with a deploy.
      return cached(respond(JSON.stringify(ALLOWED_EXTENSIONS), 200), 3600);

    case "packages": {
      const names: Array<string> = [];
      for await (const { name } of list_keys(env.CDNJS_PACKAGES)) {
        names.push(name);
      }
      // New packages are not added often.
      return cached(respond(JSON.stringify(names), 200), 3600);
    }

    case "package": {
      const value = await env.CDNJS_PACKAGES.get(route.package_name);
      // The autoupdater runs about once per hour.
      return cached(
        value === null
          ? respond("metadata not found", 404)
          : respond(value, 200),
        3600,
      );
    }

    case "sris": {
      const sris: Record<string, string> = {};
      const prefix = `${route.package_name}/${route.version_name ?? ""}`;
      for await (const { name, metadata } of list_keys<{ sri: string }>(
        env.CDNJS_SRIS,
        prefix,
      )) {
        // The bot stores every SRI key with { sri } metadata.
        if (!metadata) {
          throw new Error(`no SRI metadata on ${name}`);
        }
        sris[name] = metadata.sri;
      }
      // The autoupdater runs about once per hour.
      return cached(respond(JSON.stringify(sris), 200), 3600);
    }

    case "aggregated": {
      const value = await env.CDNJS_AGGREGATED_METADATA.get(
        route.package_name,
        "arrayBuffer",
      );
      if (value === null) {
        // New packages are not added often.
        return cached(respond("metadata not found", 404), 3600);
      }
      // The API uses this metadata to update itself often.
      return cached(respond_bytes(value), 300);
    }

    case "versions": {
      const prefix = `${route.package_name}/`;
      const versions: Array<string> = [];
      for await (const { name } of list_keys(env.CDNJS_VERSIONS, prefix)) {
        versions.push(name.slice(prefix.length));
      }
      // The autoupdater runs about once per hour.
      return cached(respond(JSON.stringify(versions), 200), 3600);
    }

    case "version": {
      const key = `${route.package_name}/${route.version_name}`;
      const value = await env.CDNJS_VERSIONS.get(key, "arrayBuffer");
      if (value === null) {
        // The autoupdater runs about once per hour.
        return cached(respond(`version not found: ${key}`, 404), 3600);
      }
      // A version is immutable once in KV, so cache it for a year.
      return cached(respond_bytes(value), 31_536_000);
    }

    case "favicon":
      return respond("not found", 404);

    case "unknown":
      return respond("invalid request", 403);
  }
}

function respond(body: string, status: number): Response {
  return new Response(body, { status });
}

function cached(response: Response, max_age: number): Response {
  response.headers.set("Cache-Control", `max-age=${max_age}`);
  return response;
}

/**
 * Responds with a KV value read as an ArrayBuffer. The bot gzips aggregated
 * metadata, and file lists over 20 MiB of JSON because a KV value holds at most
 * 25 MiB. A gzipped value is sent as it is with encodeBody "manual", so HTTP
 * clients inflate it once. Without "manual" the runtime gzips it again.
 */
function respond_bytes(value: ArrayBuffer): Response {
  const bytes = new Uint8Array(value);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return new Response(value, {
      headers: { "Content-Encoding": "gzip" },
      encodeBody: "manual",
    });
  }
  return respond(new TextDecoder().decode(bytes), 200);
}

/** Every key under a prefix. KV lists at most 1000 per call. */
async function* list_keys<Metadata = unknown>(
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
