import * as v from 'valibot';

// PublicCheckoutOffer in the service's CheckoutHttpContracts.cs.
const PlusOfferSchema = v.object({
  group: v.pipe(v.string(), v.minLength(1)),
  plan: v.literal('plus'),
  billingType: v.literal('one_time'),
  amountMinor: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  currency: v.literal('USD'),
  trialDurationDays: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});

type PlusOffer = v.InferOutput<typeof PlusOfferSchema>;
export type PlusOfferState =
  | { status: 'loading' }
  | { status: 'ready'; offer: PlusOffer }
  | { status: 'unavailable'; reason: 'unconfigured' | 'unavailable' | 'rate-limited' | 'invalid-response' };

/** Anonymous public read: never loads an account, reserves a price or grants access. */
export async function loadPlusOffer(
  origin: string | null,
  request: typeof fetch = (...args) => fetch(...args),
): Promise<Exclude<PlusOfferState, { status: 'loading' }>> {
  if (!origin) return { status: 'unavailable', reason: 'unconfigured' };
  let response: Response;
  try {
    response = await request(`${origin}/v1/checkouts/offer`, {
      method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { status: 'unavailable', reason: 'unavailable' };
  }
  if (response.status === 429) return { status: 'unavailable', reason: 'rate-limited' };
  if (!response.ok) return { status: 'unavailable', reason: 'unavailable' };
  let raw: unknown;
  try { raw = await response.json(); }
  catch { return { status: 'unavailable', reason: 'invalid-response' }; }
  const parsed = v.safeParse(PlusOfferSchema, raw);
  return parsed.success
    ? { status: 'ready', offer: parsed.output }
    : { status: 'unavailable', reason: 'invalid-response' };
}
