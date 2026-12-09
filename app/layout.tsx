import type { Metadata, Viewport } from 'next'
import { DM_Sans, IBM_Plex_Mono, Syne } from 'next/font/google'
import './globals.css'

const syne = Syne({ subsets: ['latin'], variable: '--font-syne', display: 'swap' })
const dmSans = DM_Sans({ subsets: ['latin'], variable: '--font-dm-sans', display: 'swap' })
const ibmPlexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-ibm-plex-mono', display: 'swap' })

export const metadata: Metadata = {
  title: { default: 'OmniProcure — Component sourcing, made clear', template: '%s · OmniProcure' },
  description: 'Import a bill of materials, compare component sourcing options, and save parts in one electronics procurement workspace.',
  applicationName: 'OmniProcure',
}

export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#f5f8fb',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${syne.variable} ${dmSans.variable} ${ibmPlexMono.variable}`}>
        {children}
      </body>
    </html>
  )
}
