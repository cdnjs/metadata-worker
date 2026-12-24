import { defineCloudflareOptions } from "@sentry/cloudflare";

// Sentry's Vite plugin finds this file by its name. It wraps the Worker's
// default export with these options, so Sentry starts before each request, with
// one client per isolate.
export default defineCloudflareOptions((env: Env) => ({
  dsn: env.SENTRY_DSN,
  environment: env.ENV,
  // Service token for a Sentry host behind Cloudflare Access. Both values are
  // Worker secrets.
  transportOptions: {
    headers: {
      "CF-Access-Client-ID": env.SENTRY_CLIENT_ID,
      "CF-Access-Client-Secret": env.SENTRY_CLIENT_SECRET,
    },
  },
  // Send the method and path of a failed request, nothing about the client.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
  },
  // The SDK adds the client's timezone and has no option to leave it out.
  beforeSend: (event) => {
    delete event.contexts?.culture;
    return event;
  },
  // Dedupe drops an error equal to the last one in the isolate, so an outage
  // would count as one failed request.
  integrations: (defaults) => defaults.filter((i) => i.name !== "Dedupe"),
  // No body is streamed. By default Sentry takes text/plain for a stream and
  // copies it chunk by chunk.
  isStreamingResponse: () => false,
}));
