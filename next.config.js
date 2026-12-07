/** @type {import('next').NextConfig} */
const nextConfig = {
  productionBrowserSourceMaps: false, // do not publish readable source to every visitor
  // Headless Chromium for the server-side PDF route must stay a plain Node
  // dependency (not bundled), and its binary files must ship with the route.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: {
    "/api/pdf": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        // Stops other websites framing CODA (clickjacking). "self" keeps CODA's own FIFA CE page working,
        // because it is shown inside CODA from the same address.
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        // CODA uses the microphone (FIFA CE) and nothing else.
        { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=()" },
      ],
    }];
  },
};
module.exports = nextConfig;
