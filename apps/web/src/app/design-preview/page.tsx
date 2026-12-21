import { notFound } from 'next/navigation';
import DashboardPreview from '@/components/dashboard/DashboardPreview';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Local design preview', robots: { index: false, follow: false } };
export default async function DesignPreview({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if (process.env.NODE_ENV !== 'development' || process.env.DASHBOARD_DESIGN_PREVIEW !== 'true') notFound();
  return <DashboardPreview view={(await searchParams).view || 'feed'} />;
}
