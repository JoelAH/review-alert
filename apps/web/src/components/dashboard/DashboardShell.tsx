'use client';
import { useEffect, useState } from 'react';
import NextLink from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ThemeProvider } from '@mui/material/styles';
import { Alert, Avatar, Box, Button, Divider, Drawer, IconButton, Stack, Typography } from '@mui/material';
import { HistoryOutlined, ForumOutlined, ViewListOutlined, TaskAltOutlined, TrendingUpOutlined, SearchOutlined, DescriptionOutlined,
  AutoAwesomeOutlined, TuneOutlined, LogoutOutlined, MenuRounded, CloseRounded, ArrowForwardRounded, ExpandMoreRounded } from '@mui/icons-material';
import type { User } from '@/lib/models/client/user';
import { signOut } from '@/lib/firebase/auth';
import { signOutOfServer } from '@/lib/services/auth';
import { QuestService } from '@/lib/services/quests';
import { QuestState } from '@/lib/models/client/quest';
import { workspaceTheme } from './workspace-theme';

const pages = [
  { label: 'Reviews', path: '/dashboard/feed', icon: ViewListOutlined, description: 'Every review is a chance to build something better.', group: 'Workspace' },
  { label: 'Quests', path: '/dashboard/quests', icon: TaskAltOutlined, description: 'Turn customer feedback into your next improvements.', group: 'Workspace' },
  { label: 'Search reviews', path: '/dashboard/search', icon: SearchOutlined, description: 'Find the feedback behind a question.', group: 'Workspace' },
  { label: 'Ask your reviews', path: '/dashboard/assistant', icon: AutoAwesomeOutlined, description: 'Follow the evidence from feedback to understanding.', group: 'Intelligence' },
  { label: 'Documents', path: '/dashboard/documents', icon: DescriptionOutlined, description: 'Keep your product knowledge close to your feedback.', group: 'Intelligence' },
  { label: 'Agent connections', path: '/dashboard/connections', icon: TuneOutlined, description: 'Control which apps your agents can read.', group: 'Manage' },
  { label: 'Audit log', path: '/dashboard/audit-log', icon: HistoryOutlined, description: 'Track review collection and email alerts.', group: 'Manage' },
  { label: 'Progress', path: '/dashboard/progress', icon: TrendingUpOutlined, description: 'See the progress behind your product improvements.', group: 'Manage' },
  { label: 'Command Center', path: '/dashboard/command-center', icon: TuneOutlined, description: 'Manage the apps and preferences in your workspace.', group: 'Manage' },
];
type Props = { children: React.ReactNode; user: User | null; semanticSearchEnabled?: boolean; documentsEnabled?: boolean;
  mcpEnabled?: boolean; assistantEnabled?: boolean; preview?: boolean; activePath?: string };
export default function DashboardShell({ children, user, semanticSearchEnabled = false, documentsEnabled = false, mcpEnabled = false, assistantEnabled = false, preview = false, activePath }: Props) {
  const pathname = usePathname(), router = useRouter();
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [signingOut, setSigningOut] = useState(false);
  const [openQuests, setOpenQuests] = useState<number | null>(null);
  useEffect(() => {
    let active = true; setOpenQuests(null);
    if (user?.uid && !preview) void QuestService.fetchQuests().then(result => {
      if (active) setOpenQuests(result.quests.filter(quest => quest.state === QuestState.OPEN || quest.state === QuestState.IN_PROGRESS).length);
    }).catch(() => { /* Navigation remains available if counts cannot load. */ });
    return () => { active = false; };
  }, [user?.uid, preview]);
  const current = pages.find(page => (activePath || pathname).startsWith(page.path)) || pages[0];
  const allowed = pages.filter(page => (!preview || page.path !== '/dashboard/audit-log') && (page.path !== '/dashboard/connections' || mcpEnabled) && (page.path !== '/dashboard/search' || semanticSearchEnabled) &&
    (page.path !== '/dashboard/documents' || documentsEnabled) && (page.path !== '/dashboard/assistant' || assistantEnabled));
  const href = (path: string) => preview ? `/design-preview?view=${path.split('/').pop()}` : path;
  const email = user?.email || 'Your workspace';
  const initials = email.split('@')[0].slice(0, 2).toUpperCase();
  async function logout() {
    if (preview || signingOut) return; setSigningOut(true); setError('');
    try { await signOut(); await signOutOfServer(); router.replace('/'); }
    catch { setError('Could not sign out. Please try again.'); setSigningOut(false); }
  }
  const navigation = <Box sx={{ background: '#142d25', color: '#ecf5ee', height: '100%', overflowY: 'auto', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', '& > *': { flexShrink: 0 }, px: 2, py: 3 }}>
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 1, mb: 4 }}>
      <Box sx={{ width: 34, height: 34, borderRadius: '10px', background: '#d4f1a5', color: '#183b27', display: 'grid', placeItems: 'center' }}><ForumOutlined sx={{ fontSize: 22 }} /></Box>
      <Typography component={NextLink} href={href('/dashboard/feed')} sx={{ color: 'inherit', textDecoration: 'none', fontSize: 17, fontWeight: 700, letterSpacing: '-0.035em' }}>AppReviewQuest</Typography>
      <IconButton aria-label="Close navigation" onClick={() => setOpen(false)} sx={{ display: { md: 'none' }, color: '#ecf5ee', ml: 'auto' }}><CloseRounded /></IconButton>
    </Stack>
    <Box component="nav" aria-label="Workspace navigation" sx={{ flex: 1 }}>
      {['Workspace', 'Intelligence', 'Manage'].map(group => {
        const items = allowed.filter(page => page.group === group); if (!items.length) return null;
        return <Box key={group} sx={{ mb: 3 }}>
          <Typography sx={{ color: '#9cb2a6', fontSize: 11, fontWeight: 700, px: 1.5, mb: 1 }}>{group}</Typography>
          <Stack spacing={0.5}>{items.map(page => {
            const Icon = page.icon, selected = page.path === current.path;
            return <Button component={NextLink} key={page.path} href={href(page.path)} aria-current={selected ? 'page' : undefined}
              onClick={() => setOpen(false)} startIcon={<Icon sx={{ fontSize: '20px !important' }} />}
              sx={{ minHeight: 43, justifyContent: 'flex-start', px: 1.5, fontWeight: selected ? 700 : 400, color: selected ? '#e7f8d4' : '#bfd0c5',
                background: selected ? '#2b4638' : 'transparent', '&:hover': { background: '#263f34', color: '#fff' } }}>{page.label}{page.path === '/dashboard/quests' && openQuests !== null && openQuests > 0 && <Box component="span" aria-label={`${openQuests} active quests`} sx={{ ml: 'auto', px: .75, borderRadius: 1, bgcolor: '#3c5949', color: '#e7f8d4', fontSize: 11 }}>{openQuests}</Box>}</Button>;
          })}</Stack>
        </Box>;
      })}
    </Box>
    <Divider sx={{ borderColor: '#345044', mb: 2 }} />
    <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1, minWidth: 0 }}>
      <Avatar sx={{ width: 33, height: 33, bgcolor: '#3e5c4d', color: '#eff7ed', fontSize: 12 }}>{initials}</Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}><Typography sx={{ fontSize: 12, fontWeight: 700 }}>My workspace</Typography><Typography sx={{ color: '#adbfaf', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{email}</Typography></Box>
      <IconButton aria-label="Sign out" disabled={preview || signingOut} onClick={() => void logout()} sx={{ color: '#bfd0c5', '&.Mui-disabled': { color: '#819c8a' } }}><LogoutOutlined sx={{ fontSize: 18 }} /></IconButton>
    </Stack>
  </Box>;
  return <ThemeProvider theme={workspaceTheme}><Box className="feedback-workspace" sx={{ minHeight: '100vh', bgcolor: 'background.default', color: 'text.primary',
    '& ::selection': { backgroundColor: '#d7ebc7', color: '#153e2b' }, '& :focus-visible': { outline: '3px solid #5b9279', outlineOffset: 3 },
    '& input, & textarea': { caretColor: '#176957' }, '& a': { textUnderlineOffset: '3px' },
    '& *': { scrollbarWidth: 'thin', scrollbarColor: '#bfcdc0 transparent' },
    '@media (prefers-reduced-motion: reduce)': { '& *': { animation: 'none !important', transition: 'none !important', scrollBehavior: 'auto !important' } } }}>
    <Box component="a" href="#workspace-main" sx={{ position: 'fixed', top: -60, left: 16, zIndex: 1500, bgcolor: '#fff', color: 'primary.main', p: 1.5, borderRadius: 1, '&:focus': { top: 12 } }}>Skip to content</Box>
    <Box component="aside" sx={{ display: { xs: 'none', md: 'block' }, width: 232, position: 'fixed', inset: '0 auto 0 0', zIndex: 1100 }}>{navigation}</Box>
    <Drawer open={open} onClose={() => setOpen(false)} sx={{ display: { md: 'none' }, '& .MuiDrawer-paper': { width: 270 } }}>{navigation}</Drawer>
    <Box sx={{ ml: { md: '232px' }, minWidth: 0 }}>
      <Box component="header" sx={{ height: 72, px: { xs: 2, sm: 4 }, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2,
        background: '#fbfcf9', borderBottom: '1px solid', borderColor: 'divider' }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ minWidth: 0 }}>
          <IconButton aria-label="Open navigation" onClick={() => setOpen(true)} sx={{ display: { md: 'none' } }}><MenuRounded /></IconButton>
          <Typography variant="body2" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>Workspace</Typography><Typography color="text.disabled" sx={{ display: { xs: 'none', sm: 'block' } }}>/</Typography>
          <Typography variant="body2" fontWeight={700} noWrap>{current.label}</Typography>
        </Stack>
        <Button component={NextLink} href={href('/dashboard/command-center')} endIcon={<ExpandMoreRounded />} sx={{ color: 'text.primary', minWidth: 0, px: 1, fontWeight: 400 }}>
          {user?.apps?.length ? `${user.apps.length} connected app${user.apps.length === 1 ? '' : 's'}` : 'Manage apps'}
        </Button>
      </Box>
      <Box component="main" id="workspace-main" tabIndex={-1} sx={{ maxWidth: 1280, mx: 'auto', p: { xs: 2, sm: 3, lg: 4 }, outline: 'none !important' }}>
        {preview && <Alert severity="info" sx={{ mb: 3 }}>Design preview · all content below is sample data. No live requests or AI calls.</Alert>}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} justifyContent="space-between" spacing={2} sx={{ mb: 3.5 }}>
          <Box><Typography component="h1" variant="h1" sx={{ mb: 1 }}>{current.label}</Typography><Typography color="text.secondary" sx={{ maxWidth: '65ch' }}>{current.description}</Typography></Box>
          {assistantEnabled && current.path === '/dashboard/feed' && <Button component={NextLink} href={href('/dashboard/assistant')} variant="contained" startIcon={<AutoAwesomeOutlined />} endIcon={<ArrowForwardRounded />} sx={{ flexShrink: 0 }}>Ask your reviews</Button>}
        </Stack>
        {children}
      </Box>
    </Box>
  </Box></ThemeProvider>;
}
