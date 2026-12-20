'use client';
import { createTheme } from '@mui/material/styles';

// Scoped to the authenticated workspace; public pages keep their existing theme.
export const workspaceTheme = createTheme({
  palette: { primary: { main: '#176957', dark: '#104d40', light: '#e5f2ed', contrastText: '#ffffff' },
    secondary: { main: '#53665e' }, background: { default: '#f5f6f2', paper: '#ffffff' },
    text: { primary: '#202d28', secondary: '#64716a' }, divider: '#e1e7e0',
    success: { main: '#287451', light: '#e9f4ed' }, warning: { main: '#94641e', light: '#fcf3df' },
    error: { main: '#b74c42', light: '#fcf0ed' }, info: { main: '#3c6c8c', light: '#edf4f8' } },
  shape: { borderRadius: 12 },
  typography: { fontFamily: 'inherit', h1: { fontSize: '2rem', fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 1.2 },
    h2: { fontSize: '1.5rem', fontWeight: 700, letterSpacing: '-0.025em' }, h3: { fontSize: '1.2rem', fontWeight: 700 },
    h4: { fontSize: '1.5rem', fontWeight: 700 }, h5: { fontSize: '1.25rem', fontWeight: 700 }, h6: { fontSize: '1rem', fontWeight: 700 },
    body1: { fontSize: '0.9375rem', lineHeight: 1.7 }, body2: { fontSize: '0.875rem', lineHeight: 1.65 },
    button: { textTransform: 'none', fontWeight: 700, fontSize: '0.875rem' }, caption: { fontSize: '0.75rem', lineHeight: 1.5 } },
  components: {
    MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { minHeight: 42, borderRadius: 9, paddingInline: 18 },
      outlined: { borderColor: '#d8e0d9', color: '#334b40', backgroundColor: '#fff' }, containedPrimary: { '&:hover': { backgroundColor: '#104d40' } } } },
    MuiCard: { defaultProps: { elevation: 0 }, styleOverrides: { root: { border: '1px solid #e1e7e0', borderRadius: 14, backgroundImage: 'none' } } },
    MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' }, outlined: { borderColor: '#e1e7e0' } } },
    MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 9, backgroundColor: '#fff', '& fieldset': { borderColor: '#d8e0d9' }, '&:hover fieldset': { borderColor: '#9baa9e' } }, input: { padding: '12px 14px' } } },
    MuiInputLabel: { styleOverrides: { root: { fontSize: '0.875rem' } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 600, fontSize: '0.75rem', height: 27 }, outlined: { borderColor: '#d8e0d9' } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: 10, alignItems: 'center' } } },
    MuiTableCell: { styleOverrides: { head: { color: '#64716a', fontWeight: 700, backgroundColor: '#f8faf7' }, root: { borderBottomColor: '#e7ece5' } } },
    MuiLinearProgress: { styleOverrides: { root: { height: 6, borderRadius: 8, backgroundColor: '#edf0ea' }, bar: { borderRadius: 8 } } },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 16 } } },
  },
});
