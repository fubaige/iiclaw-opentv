import type { Locale } from './locale.ts';

/**
 * Community group labels. The QR image itself is configured in the admin
 * panel (`official_website_qr_code`) and read from the runtime brand config;
 * no group links or QR images are hard-coded here.
 */
export const communityChat = {
  'zh-CN': {
    platform: 'qrcode',
    label: '交流群',
    title: '官方交流群',
    description: '扫码加入官方交流群，和其他创作者分享作品、交流技巧。',
    open: '查看群二维码',
  },
  'en-US': {
    platform: 'qrcode',
    label: 'Community',
    title: 'Community group',
    description: 'Scan the QR code to join the community and chat with other creators.',
    open: 'Open QR code',
  },
  'ja-JP': {
    platform: 'qrcode',
    label: 'コミュニティ',
    title: 'コミュニティグループ',
    description: 'QR コードをスキャンしてコミュニティに参加し、他のクリエイターと交流しましょう。',
    open: 'QR コードを開く',
  },
  'ko-KR': {
    platform: 'qrcode',
    label: '커뮤니티',
    title: '커뮤니티 그룹',
    description: 'QR 코드를 스캔하여 커뮤니티에 참여하고 다른 크리에이터와 소통하세요.',
    open: 'QR 코드 열기',
  },
} as const satisfies Record<Locale, object>;
