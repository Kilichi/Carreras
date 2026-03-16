import react from "@astrojs/react";

/** @type {import('astro').AstroUserConfig} */
export default {
  integrations: [react()],
  srcDir: "src",
  server: {
    port: 4321,
    host: true
  }
};

