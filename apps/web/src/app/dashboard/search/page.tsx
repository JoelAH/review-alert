import { Alert } from '@mui/material';
import SemanticReviewSearch from '@/components/dashboard/SemanticReviewSearch';
import { checkAuth } from '@/lib/services/middleware';
import { semanticSearchEnabled } from '@/lib/search/access';

export default async function SearchPage() {
  const claims = await checkAuth();
  if (!semanticSearchEnabled(claims?.uid || '')) {
    return <Alert severity="info">Semantic search is not available for this account yet.</Alert>;
  }
  return <SemanticReviewSearch />;
}
