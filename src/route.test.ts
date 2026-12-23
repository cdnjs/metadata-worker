import { describe, expect, it } from "vite-plus/test";
import { parse_route } from "./route.js";

const package_name = "jquery";

describe("parse_route", () => {
  it.each([
    ["/extensions", { type: "extensions" }],
    ["/favicon.ico", { type: "favicon" }],
    ["/packages", { type: "packages" }],
    ["/packages/jquery", { type: "package", package_name }],
    ["/packages/jquery/all", { type: "aggregated", package_name }],
    ["/packages/jquery/versions", { type: "versions", package_name }],
    [
      "/packages/jquery/versions/3.7.1",
      { type: "version", package_name, version_name: "3.7.1" },
    ],
    [
      "/packages/jquery/sris",
      { type: "sris", package_name, version_name: undefined },
    ],
    [
      "/packages/jquery/sris/3.7.1",
      { type: "sris", package_name, version_name: "3.7.1" },
    ],
    // Names that look like a resource are still packages.
    ["/packages/all", { type: "package", package_name: "all" }],
    ["/packages/versions", { type: "package", package_name: "versions" }],
  ])("matches %s", (pathname, route) => {
    expect(parse_route(pathname)).toEqual(route);
  });

  it("decodes reserved characters and an encoded slash in each name", () => {
    expect(parse_route("/packages/a%2Fb/versions/a%402.7.18")).toEqual({
      type: "version",
      package_name: "a/b",
      version_name: "a@2.7.18",
    });
  });

  it.each([
    "/",
    "",
    "/nope",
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
    expect(parse_route(pathname)).toEqual({ type: "unknown" });
  });

  it.each(["/packages/%E0%A4%A", "/packages/jquery/versions/%zz"])(
    "throws a URIError for %s",
    (pathname) => {
      expect(() => parse_route(pathname)).toThrow(URIError);
    },
  );
});
