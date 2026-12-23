import { reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { ALLOWED_EXTENSIONS } from "./constants.js";

const ORIGIN = "https://metadata.test";
const HOUR = "max-age=3600";
const YEAR = "max-age=31536000";

const get = (path: string) => exports.default.fetch(`${ORIGIN}${path}`);

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

/** Status, caching and body of a response, for one toEqual per route. */
async function summary(response: Response) {
  return {
    status: response.status,
    cache: response.headers.get("Cache-Control"),
    type: response.headers.get("Content-Type"),
    body: await response.text(),
  };
}

const text = (status: number, cache: string | null, body: string) => ({
  status,
  cache,
  type: "text/plain;charset=UTF-8",
  body,
});

/** Stores an SRI the way cdnjs-bot does: in the key's metadata, with no value. */
async function putSri(key: string, sri: string): Promise<void> {
  await env.CDNJS_SRIS.put(key, "", { metadata: { sri } });
}

function mockSentry() {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}"));
}

beforeEach(() => reset());

describe("GET /packages", () => {
  it("lists every package name", async () => {
    await env.CDNJS_PACKAGES.put("jquery", "{}");
    await env.CDNJS_PACKAGES.put("vue", "{}");
    expect(await summary(await get("/packages"))).toEqual(
      text(200, HOUR, '["jquery","vue"]'),
    );
  });

  it("follows the list cursor past 1000 keys", async () => {
    const names = Array.from(
      { length: 1001 },
      (_, i) => `p${String(i).padStart(4, "0")}`,
    );
    await Promise.all(names.map((name) => env.CDNJS_PACKAGES.put(name, "{}")));
    expect(await (await get("/packages")).json()).toEqual(names);
  });
});

describe("GET /packages/:name", () => {
  it("returns the stored JSON unchanged", async () => {
    const stored = '{"name":"jquery","author":"José 🚀"}';
    await env.CDNJS_PACKAGES.put("jquery", stored);
    expect(await summary(await get("/packages/jquery"))).toEqual(
      text(200, HOUR, stored),
    );
  });

  it("answers a cached 404 for an unknown package", async () => {
    expect(await summary(await get("/packages/nope"))).toEqual(
      text(404, HOUR, "metadata not found"),
    );
  });
});

describe("GET /packages/:name/versions", () => {
  it("lists only this package's versions", async () => {
    await env.CDNJS_VERSIONS.put("jquery/3.7.0", "[]");
    await env.CDNJS_VERSIONS.put("jquery/3.7.1", "[]");
    await env.CDNJS_VERSIONS.put("jquery-ui/1.0.0", "[]");
    expect(await summary(await get("/packages/jquery/versions"))).toEqual(
      text(200, HOUR, '["3.7.0","3.7.1"]'),
    );
  });

  it("returns an empty list for an unknown package", async () => {
    expect(await summary(await get("/packages/nope/versions"))).toEqual(
      text(200, HOUR, "[]"),
    );
  });
});

describe("GET /packages/:name/versions/:version", () => {
  it("returns the stored file list for a year", async () => {
    const stored = '["jquery.js","fünf.js"]';
    await env.CDNJS_VERSIONS.put("jquery/3.7.1", stored);
    expect(await summary(await get("/packages/jquery/versions/3.7.1"))).toEqual(
      text(200, YEAR, stored),
    );
  });

  it("returns an empty value unchanged", async () => {
    await env.CDNJS_VERSIONS.put("jquery/3.7.1", "");
    expect(await summary(await get("/packages/jquery/versions/3.7.1"))).toEqual(
      text(200, YEAR, ""),
    );
  });

  it("decodes reserved characters in the version (%40)", async () => {
    await env.CDNJS_VERSIONS.put("scatterjs-core/scatterjs-core@2.7.18", "[]");
    const response = await get(
      "/packages/scatterjs-core/versions/scatterjs-core%402.7.18",
    );
    expect(response.status).toBe(200);
  });

  it("sends a gzipped file list with one gzip layer", async () => {
    const stored = '["a.js","b.js"]';
    await env.CDNJS_VERSIONS.put("mdi/4.0.0", await gzip(stored));
    const response = await get("/packages/mdi/versions/4.0.0");
    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(response.headers.get("Cache-Control")).toBe(YEAR);
    expect(await response.text()).toBe(stored);
  });

  it("answers a cached 404 for an unknown version", async () => {
    expect(await summary(await get("/packages/jquery/versions/0.0.0"))).toEqual(
      text(404, HOUR, "version not found: jquery/0.0.0"),
    );
  });
});

describe("GET /packages/:name/all", () => {
  it("sends the gzipped aggregate with one gzip layer", async () => {
    const stored = '{"name":"jquery","assets":[]}';
    await env.CDNJS_AGGREGATED_METADATA.put("jquery", await gzip(stored));
    const response = await get("/packages/jquery/all");
    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(response.headers.get("Cache-Control")).toBe("max-age=300");
    expect(await response.text()).toBe(stored);
  });

  it("answers a cached 404 for an unknown package", async () => {
    expect(await summary(await get("/packages/nope/all"))).toEqual(
      text(404, HOUR, "metadata not found"),
    );
  });
});

describe("GET /packages/:name/sris", () => {
  beforeEach(async () => {
    await putSri("jquery/1.1.0/jquery.js", "sha512-a");
    await putSri("jquery/1.10.0/jquery.js", "sha512-b");
    await putSri("jquery-ui/1.1.0/jquery-ui.js", "sha512-c");
  });

  it("maps every file of the package to its SRI", async () => {
    expect(await summary(await get("/packages/jquery/sris"))).toEqual(
      text(
        200,
        HOUR,
        '{"jquery/1.1.0/jquery.js":"sha512-a","jquery/1.10.0/jquery.js":"sha512-b"}',
      ),
    );
  });

  it("maps every file of one version to its SRI", async () => {
    expect(await summary(await get("/packages/jquery/sris/1.10.0"))).toEqual(
      text(200, HOUR, '{"jquery/1.10.0/jquery.js":"sha512-b"}'),
    );
  });

  it("matches the version as a prefix, so 1.1 returns 1.1.0 and 1.10.0", async () => {
    const sris = await (await get("/packages/jquery/sris/1.1")).json<object>();
    expect(Object.keys(sris)).toEqual([
      "jquery/1.1.0/jquery.js",
      "jquery/1.10.0/jquery.js",
    ]);
  });
});

describe("other routes", () => {
  it("returns the allowed extensions", async () => {
    expect(await summary(await get("/extensions"))).toEqual(
      text(200, HOUR, JSON.stringify(ALLOWED_EXTENSIONS)),
    );
  });

  it.each([
    "/",
    "/nope",
    "/favicon.ico",
    "/packages/",
    "/packages/jquery/",
    "/packages/jquery/nope",
    "/packages/jquery/all/",
    "/packages/jquery/sris/",
    "/packages/jquery/versions/",
    "/packages/jquery/versions/3.7.1/jquery.js",
    "/packages//versions",
  ])("answers 403 for %s", async (path) => {
    expect(await summary(await get(path))).toEqual(
      text(403, null, "invalid request"),
    );
  });
});

describe("errors", () => {
  const vars = env as { ENV: string; SENTRY_DSN: string };

  beforeEach(() => {
    vars.ENV = "production";
    vars.SENTRY_DSN = "https://key@sentry.test/1";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vars.ENV = "dev";
    vars.SENTRY_DSN = "";
  });

  it("answers 500 and reports a KV failure to Sentry through Access", async () => {
    const sentry = mockSentry();
    vi.spyOn(env.CDNJS_PACKAGES, "get").mockRejectedValue(new Error("KV down"));
    expect(await summary(await get("/packages/jquery"))).toEqual(
      text(500, null, "something went wrong"),
    );
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
    const [url, init] = sentry.mock.calls[0] ?? [];
    expect(String(url)).toContain("https://sentry.test/api/1/envelope/");
    expect(init?.headers).toMatchObject({
      "CF-Access-Client-ID": "test-id",
      "CF-Access-Client-Secret": "test-secret",
    });
    expect(String(init?.body)).toContain("KV down");
  });

  it("answers 500 for a malformed percent escape", async () => {
    mockSentry();
    expect(await summary(await get("/packages/%E0%A4%A"))).toEqual(
      text(500, null, "something went wrong"),
    );
  });

  it("sends nothing to Sentry for a successful request", async () => {
    const sentry = mockSentry();
    await get("/extensions");
    expect(sentry).not.toHaveBeenCalled();
  });
});
