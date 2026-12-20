import { notFound } from 'next/navigation';
import { demoBrowserEnabled } from '@/lib/documents/demo-bridge';
import DocumentDemo from '@/components/documents/DocumentDemo';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Local document demo', robots: { index: false, follow: false } };
export default function DocumentDemoPage() {
  if (!demoBrowserEnabled()) notFound();
  return <DocumentDemo />;
}
