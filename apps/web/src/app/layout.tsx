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
  metadataBase: new URL('https://www.appreviewquest.com'),
  title: { default: 'App Review Monitoring for AI Agents via MCP | ReviewQuest', template: '%s | ReviewQuest' },
  description: 'Preview AI agent access via MCP. Search Google Play, App Store and Chrome Web Store reviews, compare ratings and spot recurring bugs with read-only access.',
  applicationName: 'ReviewQuest',
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website', locale: 'en_US', siteName: 'ReviewQuest',
    title: 'App Review Monitoring for AI Agents via MCP | ReviewQuest',
    description: 'Preview AI agent access via MCP. Search Google Play, App Store and Chrome Web Store reviews, compare ratings and spot recurring bugs with read-only access.',
    images: [{ url: 'https://www.appreviewquest.com/social-preview.png', width: 1200, height: 630, alt: 'ReviewQuest — App review monitoring and feedback management' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'App Review Monitoring for AI Agents via MCP | ReviewQuest',
    description: 'Preview AI agent access via MCP. Search Google Play, App Store and Chrome Web Store reviews, compare ratings and spot recurring bugs with read-only access.',
    images: ['https://www.appreviewquest.com/social-preview.png'],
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
