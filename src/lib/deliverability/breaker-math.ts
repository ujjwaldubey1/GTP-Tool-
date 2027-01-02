import { BOUNCE_BREAKER } from "../domain/constants";

/** Hard-bounce circuit breaker. Fires at >=2% after 10 sends, or after 2 bounces in a short sample. */
export function shouldTriggerBounceBreaker(sendsTotal: number, hardBouncesTotal: number): boolean {
  if (sendsTotal >= BOUNCE_BREAKER.minSends && hardBouncesTotal / sendsTotal >= BOUNCE_BREAKER.rate) return true;
  if (sendsTotal > 0 && sendsTotal < BOUNCE_BREAKER.minSends && hardBouncesTotal >= BOUNCE_BREAKER.earlyBounceCount) return true;
  return false;
}
