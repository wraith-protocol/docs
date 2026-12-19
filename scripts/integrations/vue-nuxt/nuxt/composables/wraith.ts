// Fixture stand-in for the auto-imported composables that the
// `@wraith-protocol/nuxt` module registers. That package is not published
// yet, so this file declares the documented signatures, typed against the
// real `@wraith-protocol/sdk` installed in the repo root, and Nuxt's
// `nuxt prepare` picks the exports up as auto-imports exactly like the
// module would. The bodies are never executed: `nuxt prepare` only scans
// composable files for exports, and `vue-tsc` only type-checks them.
// Replace this stub with the packed module when it is published.
//
// Documented contract (see "Type safety" in guides/integrations/nuxt.mdx):
//   useWraith()         -> Wraith
//   useWraithAgent()    -> Ref<WraithAgent | null>
//   useWraithBalance()  -> { balance: Ref<Balance>, refresh: () => Promise<void> }
import { ref, shallowRef, type Ref } from "vue";
import type { Balance, Wraith, WraithAgent } from "@wraith-protocol/sdk";

function stub(notImplemented: string): never {
  throw new Error(`@wraith-protocol/nuxt fixture stub: ${notImplemented} is not implemented`);
}

export function useWraith(): Wraith {
  return stub("useWraith");
}

export function useWraithAgent(): Ref<WraithAgent | null> {
  return shallowRef<WraithAgent | null>(null);
}

export function useWraithBalance(): { balance: Ref<Balance>; refresh: () => Promise<void> } {
  return {
    balance: ref<Balance>({ native: "0", tokens: {} }),
    refresh: async () => stub("useWraithBalance().refresh"),
  };
}
