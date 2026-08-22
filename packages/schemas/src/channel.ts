import { z } from 'zod';

export const CHANNELS = ['stable', 'beta'] as const;
export const Channel = z.enum(CHANNELS);
export type Channel = z.infer<typeof Channel>;

/**
 * Channels a subscriber is entitled to. Beta is additive: a beta subscriber is still
 * offered stable Releases, so a beta line going quiet never strands anyone.
 */
export function entitledChannels(subscribed: Channel): readonly Channel[] {
  return subscribed === 'beta' ? (['stable', 'beta'] as const) : (['stable'] as const);
}
