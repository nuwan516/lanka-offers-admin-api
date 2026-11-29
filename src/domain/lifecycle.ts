/**
 * Offer lifecycle transitions. Status values live in enums.ts.
 */

import type {
  OfferChangeStatus,
  OfferLifecycleStatus,
  OfferReviewAction,
} from '@/domain/enums';
import {
  CHANGE_STATUSES,
  LIFECYCLE_STATUSES,
  PUBLIC_LIFECYCLE_STATUSES,
} from '@/domain/enums';

export type { OfferChangeStatus, OfferLifecycleStatus, OfferReviewAction };
export { CHANGE_STATUSES, LIFECYCLE_STATUSES, PUBLIC_LIFECYCLE_STATUSES };

/** Allowed lifecycle transitions per action. `null` "from" means "any". */
const TRANSITIONS: Record<
  OfferReviewAction,
  { from: OfferLifecycleStatus[] | null; to: OfferLifecycleStatus }
> = {
  APPROVE: { from: ['DISCOVERED', 'VALIDATED', 'REVIEW_REQUIRED'], to: 'APPROVED' },
  APPROVE_WITH_CORRECTIONS: {
    from: ['DISCOVERED', 'VALIDATED', 'REVIEW_REQUIRED'],
    to: 'APPROVED',
  },
  REJECT: {
    from: ['DISCOVERED', 'VALIDATED', 'REVIEW_REQUIRED', 'APPROVED'],
    to: 'REJECTED',
  },
  SEND_BACK: { from: ['APPROVED', 'REJECTED'], to: 'REVIEW_REQUIRED' },
  DISABLE: { from: null, to: 'DISABLED' },
  PUBLISH: { from: ['APPROVED'], to: 'PUBLISHED' },
  UNPUBLISH: { from: ['PUBLISHED'], to: 'REVIEW_REQUIRED' },
  EXPIRE: {
    from: ['DISCOVERED', 'VALIDATED', 'REVIEW_REQUIRED', 'APPROVED', 'PUBLISHED'],
    to: 'EXPIRED',
  },
};

export function nextLifecycleStatus(action: OfferReviewAction): OfferLifecycleStatus {
  return TRANSITIONS[action].to;
}

export function isValidTransition(
  from: OfferLifecycleStatus,
  action: OfferReviewAction
): boolean {
  const rule = TRANSITIONS[action];
  if (!rule) return false;
  if (rule.from === null) return true;
  return rule.from.includes(from);
}
