'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Container, Stack, Typography } from '@mui/material';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { firebaseAuth } from '@/lib/firebase/config';
import { demoSample } from '@/lib/documents/demo-sample';
import { parseUploadGrant, ProductDocument } from '@/lib/documents/contract';

class DemoActionError extends Error {}

export default function DocumentDemo() {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [rows, setRows] = useState<ProductDocument[]>([]);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller; setBusy(true); setError(''); setMessage('');
    const timer = setTimeout(() => controller.abort(), 90000);
    const aborted = new Promise<void>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Operation stopped')), { once: true });
    });
    // Firebase popup promises can remain pending even after our timer fires.
    // Release the controls without waiting for that external promise to settle.
    try { await Promise.race([work(controller.signal), aborted]); }
    catch (failure) { if (active.current === controller) setError(controller.signal.aborted
      ? 'Operation timed out. Refresh status before retrying.' : failure instanceof DemoActionError ? failure.message
        : 'Operation could not be confirmed. Refresh status before retrying.'); }
    finally { clearTimeout(timer); if (active.current === controller) { active.current = null; setBusy(false); } }
  }
  async function request(action: string, signal: AbortSignal, values = {}): Promise<any> {
    const response = await fetch('/api/document-demo', { method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...values }), signal });
    if (response.status === 401) throw new DemoActionError('Sign-in has not finished for this demo. Click Finish existing Google sign-in, or sign in with Google again.');
    if (response.status === 403) throw new DemoActionError('This demo requires a fresh sign-in with the authorized Google account. Sign in with Google again.');
    if (!response.ok) throw new Error('Request failed'); return response.json();
  }
  async function finishLogin(user: Pick<User, 'getIdToken'>, signal: AbortSignal) {
    if (signal.aborted) return;
    const result = await request('login', signal, { idToken: await user.getIdToken(true) });
    if (result.authenticated !== true) throw new Error('Unconfirmed login');
    if (!signal.aborted) { setRows([]); setMessage('Signed in for the local demo.'); }
  }
  const refresh = async (signal: AbortSignal) => { const result = await request('status', signal); if (!signal.aborted) setRows(result.documents); };
  const cleanup = async (signal: AbortSignal, documentId?: string) => {
    if (!window.confirm('Delete this demo’s stored files and synthetic test app? Your Firebase account and real apps are unchanged.')) return;
    const result = await request('cleanup', signal, documentId ? { documentId } : {});
    if (result.cleaned) { setRows([]); setMessage('Demo files and synthetic test app removed.'); }
    else setMessage(`Cleanup is available after ${new Date(result.waitingUntil).toLocaleString()}. The upload link must expire first.`);
  };
  return <Container maxWidth="sm" sx={{ py: 4 }}><Stack spacing={2}>
    <Typography variant="h4" component="h1">Local document demo</Typography>
    <Alert severity="info">This demo prepares one sample document. AI embedding and search are disabled.</Alert>
    <Typography>Sign in and wait for “Signed in for the local demo” before preparing the test app. Then upload the sample and extract its text.</Typography>
    <Button disabled={busy} onClick={() => void run(async signal => {
      const login = await signInWithPopup(firebaseAuth, new GoogleAuthProvider());
      await finishLogin(login.user, signal);
    })}>Sign in with Google</Button>
    <Button disabled={busy} onClick={() => void run(async signal => {
      await firebaseAuth.authStateReady();
      const user = firebaseAuth.currentUser;
      if (!user) throw new DemoActionError('No Google sign-in was found in this browser. Click Sign in with Google first.');
      await finishLogin(user, signal);
    })}>Finish existing Google sign-in</Button>
    <Button disabled={busy} onClick={() => void run(async signal => { await request('setup', signal); await refresh(signal); setMessage('Synthetic test app prepared.'); })}>Prepare test app</Button>
    <Button disabled={busy} onClick={() => void run(async signal => {
      const file = new File([demoSample.text], demoSample.filename, { type: demoSample.contentType });
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), n => n.toString(16).padStart(2, '0')).join('');
      const raw = await request('upload', signal);
      const grant = parseUploadGrant(raw, { appId: raw.appId, filename: file.name, contentType: demoSample.contentType, sizeBytes: file.size, sha256 });
      if (!grant) throw new Error('Invalid grant');
      const put = await fetch(grant.upload.url, { method: 'PUT', body: file, headers: grant.upload.headers, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal });
      if (!put.ok) throw new Error('Upload failed');
      await request('complete', signal, { documentId: grant.documentId }); await refresh(signal); setMessage('Sample uploaded and verified.');
    })}>Upload sample document</Button>
    <Button disabled={busy} onClick={() => void run(refresh)}>Refresh status</Button>
    {!rows.length && <Button disabled={busy} onClick={() => void run(signal => cleanup(signal))}>Clean up empty test app</Button>}
    {rows.map(doc => <Stack key={doc.documentId} spacing={1}>
      <Typography>{doc.filename}: {doc.state}</Typography>
      <Button disabled={busy || doc.state !== 'pending_upload'} onClick={() => void run(async signal => { await request('complete', signal, { documentId: doc.documentId }); await refresh(signal); })}>Finish uploaded sample</Button>
      <Button disabled={busy || !['uploaded_unverified', 'extracting'].includes(doc.state)} onClick={() => void run(async signal => { await request('extract', signal, { documentId: doc.documentId }); await refresh(signal); })}>Extract sample text</Button>
      <Button disabled={busy || doc.state === 'cancel_requested'} onClick={() => void run(async signal => {
        if (!window.confirm('Remove this sample from use? Storage cleanup is a separate step.')) return;
        await request('cancel', signal, { documentId: doc.documentId }); await refresh(signal);
      })}>Remove sample</Button>
      <Button disabled={busy || doc.state !== 'cancel_requested'} onClick={() => void run(signal => cleanup(signal, doc.documentId))}>Clean up stored sample</Button>
    </Stack>)}
    {message && <Alert severity="success">{message}</Alert>}{error && <Alert severity="error">{error}</Alert>}
  </Stack></Container>;
}
