import { Alert } from '@mui/material';
import { checkAuth } from '@/lib/services/middleware';
import { documentsUIEnabled, documentPermissions } from '@/lib/documents/access';
import ProductDocuments from '@/components/dashboard/ProductDocuments';
export const dynamic = 'force-dynamic';
export default async function DocumentsPage() {
  const claims = await checkAuth();
  if (!documentsUIEnabled(claims?.uid || '')) return <Alert severity="info">Documents are not available for this account yet.</Alert>;
  return <ProductDocuments permissions={documentPermissions()} />;
}
