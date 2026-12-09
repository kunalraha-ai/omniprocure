import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { BrandMark } from '@/components/ui-shared'

export default function NotFound() {
  return (
    <main className="not-found-page">
      <section className="not-found-content">
        <BrandMark />
        <h1>Page not found</h1>
        <p>The page may have moved, or the link may be out of date.</p>
        <Link href="/dashboard" className="button button-primary">Open Dashboard <ArrowRight size={17} /></Link>
      </section>
    </main>
  )
}
