import { BRAND } from '@shared/brand';
import { getBrand } from '@shared/brand-runtime';
import type { CSSProperties } from 'react';

export interface OpenTvMarkProps {
  size?: number;
  className?: string;
  title?: string;
  decorative?: boolean;
  style?: CSSProperties;
}

/**
 * Brand mark. Uses the sub-site logo from the generated brand config
 * (served from /branding/logo.png); falls back to a plain monogram when no
 * logo is configured. There is no hard-coded OpenTV artwork.
 */
export function OpenTvMark({
  size = 20,
  className,
  title = BRAND.displayName,
  decorative = true,
  style,
}: OpenTvMarkProps) {
  const brand = getBrand();
  const logo = brand.local?.logo ? '/branding/logo.png' : brand.siteLogo;
  const shared = {
    width: size,
    height: size,
    className,
    style,
    'aria-hidden': decorative ? ('true' as const) : undefined,
    role: decorative ? undefined : ('img' as const),
    'aria-label': decorative ? undefined : title,
  };
  if (logo) {
    return (
      <img
        src={logo}
        alt=""
        draggable={false}
        {...shared}
        style={{ borderRadius: Math.max(4, Math.round(size * 0.22)), objectFit: 'contain', ...style }}
      />
    );
  }
  return (
    <span
      {...shared}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        borderRadius: Math.max(4, Math.round(size * 0.22)),
        background: 'var(--otv-accent, #6e56cf)', color: '#fff',
        fontSize: Math.max(9, Math.round(size * 0.5)), fontWeight: 700,
        ...style,
      }}
    >
      {brand.productName.slice(0, 1)}
    </span>
  );
}
