// Secrets are not in wrangler.jsonc, so `wrangler types` cannot see them.
interface QuoterSecrets {
  QUOTER_TOKEN: string;
}

interface Env extends QuoterSecrets {}

declare namespace Cloudflare {
  interface Env extends QuoterSecrets {}
}
