import { describe, expect, it } from "vite-plus/test";
import { parseRoute } from "./route.js";

const packageName = "jquery";

describe("parseRoute", () => {
  it.each([
    ["/extensions", { type: "extensions" }],
    ["/packages", { type: "packages" }],
    ["/packages/jquery", { type: "package", packageName }],
    ["/packages/jquery/all", { type: "aggregated", packageName }],
    ["/packages/jquery/versions", { type: "versions", packageName }],
    [
      "/packages/jquery/versions/3.7.1",
      { type: "version", packageName, versionName: "3.7.1" },
    ],
    [
      "/packages/jquery/sris",
      { type: "sris", packageName, versionName: undefined },
    ],
    [
      "/packages/jquery/sris/3.7.1",
      { type: "sris", packageName, versionName: "3.7.1" },
    ],
    // Names that look like a resource are still packages.
    ["/packages/all", { type: "package", packageName: "all" }],
    ["/packages/versions", { type: "package", packageName: "versions" }],
  ])("matches %s", (pathname, route) => {
    expect(parseRoute(pathname)).toEqual(route);
  });

  it("decodes reserved characters and an encoded slash in each name", () => {
    expect(parseRoute("/packages/a%2Fb/versions/a%402.7.18")).toEqual({
      type: "version",
      packageName: "a/b",
      versionName: "a@2.7.18",
    });
  });

  it.each([
    "/",
    "",
    "/nope",
    "/favicon.ico",
    "/extensions/",
    "/packages/",
    "/packages//versions",
    "/packages/jquery/",
    "/packages/jquery/nope",
    "/packages/jquery/all/x",
    "/packages/jquery/sris/",
    "/packages/jquery/versions/",
    "/packages/jquery/versions/3.7.1/",
    "/packages/jquery/versions/3.7.1/jquery.js",
    "//packages",
    "/packages/%zz/nope",
  ])("does not match %j", (pathname) => {
    expect(parseRoute(pathname)).toEqual({ type: "unknown" });
  });

  it.each(["/packages/%E0%A4%A", "/packages/jquery/versions/%zz"])(
    "throws a URIError for %s",
    (pathname) => {
      expect(() => parseRoute(pathname)).toThrow(URIError);
    },
  );
});
