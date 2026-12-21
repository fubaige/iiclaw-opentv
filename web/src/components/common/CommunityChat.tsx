import { use } from 'react';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from 'open-design-ui/popover';
import feishuLogo from '../../assets/brands/feishu-color.svg';
import { getBrand } from '@shared/brand-runtime';
import { communityChat } from '../../i18n/community-chat';
import { PortalContainer } from '../../productRoot';
import { useAppStore } from '../../store/useAppStore';
import { LazyStyle } from './LazyStyle';
import communityChatCss from './community-chat.css?inline';

/**
 * Community group entry.
 *
 * The QR code comes from the sub-site's system config (`official_website_qr_code`
 * served via `/api/public/site-config` and exposed at runtime as
 * `brand.groupQrCode`). There is no hard-coded group link or bundled QR image:
 * when the admin has not configured one, the entry stays hidden.
 */
export function CommunityChat({ header = false }: { header?: boolean }) {
  const chat = useAppStore(s => communityChat[s.locale]);
  const qrCode = getBrand().groupQrCode?.trim();
  if (!qrCode) return null;

  return (
    <Popover triggerMode="hover">
      <LazyStyle id="community-chat" css={communityChatCss} />
      <PopoverTrigger render={
        <Button
          type="button"
          variant={header ? 'plain' : 'secondary'}
          className={header ? 'otv-header-pill' : undefined}
          data-icon-tooltip-side={header ? 'bottom' : undefined}
          data-testid="community-chat"
        >
          <img src={feishuLogo} width={18} height={18} alt="" draggable={false} />
          <span>{chat.label}</span>
        </Button>
      } />
      <PopoverContent
        container={use(PortalContainer)}
        placement="bottom-end"
        positionerClassName="otv-od-positioner"
        className="otv-community-chat"
        arrow={false}
        sideOffset={6}
      >
        <PopoverTitle>{chat.title}</PopoverTitle>
        <PopoverDescription>{chat.description}</PopoverDescription>
        <img
          src={qrCode}
          width={212}
          height={212}
          alt={chat.title}
          data-testid="community-qr-code"
          referrerPolicy="no-referrer"
        />
        <div className="otv-community-actions">
          <a
            href={qrCode}
            target="_blank"
            rel="noopener noreferrer"
            data-odui-component="link-button"
            className={buttonClasses('primary', buttonSizes.sm)}
          >
            {chat.open}
            <RiArrowRightUpLine size={14} aria-hidden="true" />
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}
