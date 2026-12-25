import { config } from "zod/v4/core";

// Zod otherwise probes for eval, which the Content Security Policy blocks and
// reports in the console on every page.
config({ jitless: true });
