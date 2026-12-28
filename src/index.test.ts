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

function kvDown() {
  vi.spyOn(env.CDNJS_PACKAGES, "get").mockImplementation(() =>
    Promise.reject(new Error("KV down")),
  );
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

  it.each(["1.1", "1", "1.1.0-rc1"])(
    "does not match other versions that start with %s",
    async (version) => {
      expect(
        await summary(await get(`/packages/jquery/sris/${version}`)),
      ).toEqual(text(200, HOUR, "{}"));
    },
  );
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
    "/packages/%E0%A4%A",
  ])("answers a cached 403 for %s", async (path) => {
    expect(await summary(await get(path))).toEqual(
      text(403, HOUR, "invalid request"),
    );
  });

  const long = "a".repeat(513);
  const half = "a".repeat(256);

  // KV would throw on the key, which made each of these a 500.
  it.each([
    `/packages/${long}`,
    `/packages/${long}/all`,
    `/packages/${long}/sris`,
    `/packages/${long}/versions`,
    `/packages/${half}/sris/${half}`,
    `/packages/${half}/versions/${half}`,
  ])("answers a cached 403 for a key over KV's limit (%#)", async (path) => {
    expect(await summary(await get(path))).toEqual(
      text(403, HOUR, "invalid request"),
    );
  });
});

describe("errors", () => {
  const vars = env as { ENV: string };

  beforeEach(() => {
    vars.ENV = "production";
    vi.spyOn(console, "error").mockReturnValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vars.ENV = "dev";
  });

  it("answers 500 and reports a KV failure to Sentry through Access", async () => {
    const sentry = mockSentry();
    kvDown();
    expect(await summary(await get("/packages/jquery"))).toEqual(
      text(500, "no-store", "something went wrong"),
    );
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
    const [url, init] = sentry.mock.calls[0] ?? [];
    expect(String(url)).toContain("https://sentry.test/api/1/envelope/");
    expect(init?.headers).toMatchObject({
      "CF-Access-Client-ID": "test-id",
      "CF-Access-Client-Secret": "test-secret",
    });
    expect(String(init?.body)).toContain("KV down");
    expect(String(init?.body)).toContain(`${ORIGIN}/packages/jquery`);
  });

  it("sends nothing about the client to Sentry", async () => {
    const sentry = mockSentry();
    kvDown();
    await exports.default.fetch(
      new Request(`${ORIGIN}/packages/vue?q=private-query`, {
        headers: {
          Authorization: "private-auth",
          "CF-Connecting-IP": "192.0.2.1",
          Cookie: "session=private-cookie",
          "User-Agent": "private-agent",
        },
        cf: { timezone: "private-timezone" },
      }),
    );
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
    const body = String(sentry.mock.calls[0]?.[1]?.body);
    expect(body).toContain("/packages/vue");
    expect(body).not.toMatch(/private-|192\.0\.2\.1/);
  });

  it("reports every failed request, not only the first", async () => {
    const sentry = mockSentry();
    kvDown();
    await Promise.all([get("/packages/jquery"), get("/packages/jquery")]);
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(2));
  });

  it("logs the error itself, so different failures stay apart", async () => {
    const sentry = mockSentry();
    kvDown();
    const log = vi.spyOn(console, "error").mockReturnValue();
    await get("/packages/jquery");
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
    expect(log).toHaveBeenCalledWith(new Error("KV down"));
  });

  it("names an SRI key without metadata in the log, not in the error", async () => {
    const sentry = mockSentry();
    const key = "jquery/1.1.0/jquery.js";
    await env.CDNJS_SRIS.put(key, "");
    // Not mocked: Sentry's own wrapper around it has to run.
    const warn = vi.spyOn(console, "warn");
    const log = vi.spyOn(console, "error").mockReturnValue();
    expect((await get("/packages/jquery/sris")).status).toBe(500);
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
    expect(warn).toHaveBeenCalledWith("SRI key without metadata", { key });
    expect(log).toHaveBeenCalledWith(new Error("SRI key without metadata"));
    // As a breadcrumb.
    expect(String(sentry.mock.calls[0]?.[1]?.body)).toContain(key);
  });

  it("still answers when Sentry is unreachable", async () => {
    const sentry = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no route"));
    kvDown();
    expect((await get("/packages/react")).status).toBe(500);
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
  });

  it.each(["/extensions", "/nope", "/packages/%E0%A4%A"])(
    "sends nothing to Sentry for %s",
    async (path) => {
      const sentry = mockSentry();
      await get(path);
      expect(sentry).not.toHaveBeenCalled();
    },
  );
});
