// Stub di test per stripe: nessuna rete, nessun segreto reale.
export const calls = [];
export function reset() { calls.length = 0; }

export default class Stripe {
  constructor(key) { this.key = key; }
  checkout = {
    sessions: {
      create: async (params, options) => {
        calls.push({ key: this.key, params, options });
        return { id: "cs_test_shim", url: "https://checkout.stripe.test/c/cs_test_shim" };
      },
    },
  };
}
