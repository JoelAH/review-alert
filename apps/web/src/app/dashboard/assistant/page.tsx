import { Alert } from '@mui/material';
import { checkAuth } from '@/lib/services/middleware';
import AskReviews from '@/components/dashboard/AskReviews';
export const dynamic = 'force-dynamic';
export default async function AssistantPage() {
  const claims = await checkAuth();
  if (process.env.AI_ASSISTANT_ENABLED !== 'true' || !(process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(claims?.uid || '')) return <Alert severity="info">The assistant is not available for this account yet.</Alert>;
  return <AskReviews />;
}
