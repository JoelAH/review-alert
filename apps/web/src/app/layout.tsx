import type { Metadata } from "next";
import { AppRouterCacheProvider } from '@mui/material-nextjs/v15-appRouter';
import "./globals.scss";
import theme from './theme';
import { ThemeProvider } from "@mui/material/styles";
import { Lato } from 'next/font/google';

const lato = Lato({
  weight: ['400', '700'],
  style: ['italic', 'normal'],
  subsets: ['latin']
})

export const metadata: Metadata = {
  metadataBase: new URL('https://reviewquest.app'),
  title: { default: 'ReviewQuest | App Review Monitoring & Feedback Management', template: '%s | ReviewQuest' },
  description: 'Bring Chrome Web Store, Google Play, and App Store reviews into one dashboard. Organize customer feedback, create quests, and track product improvements.',
  applicationName: 'ReviewQuest',
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website', locale: 'en_US', siteName: 'ReviewQuest',
    title: 'ReviewQuest — Your reviews. Your next big thing.',
    description: 'All your app reviews, one clear picture. Turn customer feedback into your next product breakthrough.',
    images: [{ url: 'https://reviewquest.app/social-preview.png', width: 1200, height: 630, alt: 'ReviewQuest — App review monitoring and feedback management' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ReviewQuest — Your reviews. Your next big thing.',
    description: 'Monitor app reviews across Chrome Web Store, Google Play, and the App Store. Start free.',
    images: ['https://reviewquest.app/social-preview.png'],
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#315de6'
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://fonts.googleapis.com" />
        <meta name="format-detection" content="telephone=no" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/icon-192x192.png" type="image/png" sizes="192x192" />
        <link rel="apple-touch-icon" href="/icon-192x192.png" />
      </head>
      <AppRouterCacheProvider>
        <ThemeProvider theme={theme}>
          <body className={lato.className} suppressHydrationWarning={true}>
            <div id="__next">
              {children}
            </div>
            <div id="modal-root" />
          </body>
        </ThemeProvider>
      </AppRouterCacheProvider>
    </html>
  );
}
