import React from 'react';
import { isFlagEnabled } from '../../../config/featureFlags';
import { canAccessNavPage } from '../../nav-page-access/domain/navAccess.rules.js';
import GoPremiumButton from './GoPremiumButton';
import { buildPremiumExpiryBannerLabel } from '../domain/premiumExpiryBanner.rules';

/**
 * Home reminder when Premium has 2 or fewer days left.
 */
export default function PremiumExpiryBanner({
  daysLeft = null,
  expiresAtDisplay = null,
  userId,
  onPremiumCheck,
  allowedPages = null,
}) {
  const canRecharge = isFlagEnabled('ff.go-premium')
    && canAccessNavPage(allowedPages, 'go-premium');
  const label = buildPremiumExpiryBannerLabel({
    daysLeft,
    expiresAtDisplay,
    showRechargePrompt: canRecharge,
  });

  return (
    <div
      className="mt-2 flex w-full min-w-0 max-w-full items-center justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-2 xs:mt-3 xs:px-3 xs:py-2.5"
      role="status"
      data-testid="premium-expiry-banner"
    >
      <p className="min-w-0 flex-1 break-words text-[13px] font-semibold leading-snug text-amber-950 xs:text-sm">{label}</p>
      <GoPremiumButton
        userId={userId}
        isPremium={false}
        renew
        onPremiumCheck={onPremiumCheck}
        allowedPages={allowedPages}
      />
    </div>
  );
}
