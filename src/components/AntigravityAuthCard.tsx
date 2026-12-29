import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  LogOut,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';

interface AntigravityStatus {
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  authenticated: boolean;
  accountEmail: string | null;
  authSource: 'cli_status' | 'credentials_file' | 'none';
  hasCredentialsDir: boolean;
  loginFlow: {
    state: 'idle' | 'starting' | 'waiting_for_code' | 'verifying' | 'authenticated' | 'error';
    authUrl: string | null;
    log: string[];
    error: string | null;
  };
  checkedAt: string;
}

interface AntigravityAuthCardProps {
  onLaunchTerminal: (cmd: string) => void;
  onInstallAgy?: () => void;
  onStatusChange?: (authenticated: boolean, installed: boolean) => void;
  compact?: boolean;
}

const GoogleGIcon: React.FC = () => (
  <svg viewBox="0 0 48 48" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

export const AntigravityAuthCard: React.FC<AntigravityAuthCardProps> = ({
  onLaunchTerminal,
  onInstallAgy,
  onStatusChange,
  compact = false,
}) => {
  const [status, setStatus] = useState<AntigravityStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [codeInput, setCodeInput] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/antigravity/status');
      const data = (await resp.json()) as AntigravityStatus;
      setStatus(data);
      onStatusChange?.(data.authenticated, data.installed);
    } catch {
      // Transient fetch issue
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Poll while an interactive sign-in PTY is active
  useEffect(() => {
    const flowState = status?.loginFlow.state;
    if (flowState !== 'starting' && flowState !== 'waiting_for_code' && flowState !== 'verifying') {
      return;
    }
    const timer = setInterval(() => {
      void fetchStatus();
    }, 1200);
    return () => clearInterval(timer);
  }, [status?.loginFlow.state, fetchStatus]);

  const startGoogleSignIn = async () => {
    setSubmitting(true);
    setActionMsg(null);
    setCodeInput('');
    try {
      const resp = await fetch('/api/antigravity/login/start', { method: 'POST' });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok && data.error) {
        setActionMsg(data.error);
      }
      await fetchStatus();
    } catch (err) {
      setActionMsg(err instanceof Error ? `Could not start login: ${err.message}` : 'Could not reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim()) return;
    setSubmitting(true);
    setActionMsg(null);
    try {
      const resp = await fetch('/api/antigravity/login/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codeInput.trim() }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setActionMsg(data.error || 'Could not submit code.');
      } else {
        setCodeInput('');
        setActionMsg('Code submitted. Checking session status…');
      }
      await fetchStatus();
    } catch (err) {
      setActionMsg(err instanceof Error ? `Could not verify code: ${err.message}` : 'Could not reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelLogin = async () => {
    try {
      await fetch('/api/antigravity/login/cancel', { method: 'POST' });
    } catch {
      // Ignore cancel error if server restarted
    }
    setCodeInput('');
    setActionMsg(null);
    await fetchStatus();
  };

  const handleLogout = async () => {
    setConfirmLogout(false);
    setSubmitting(true);
    try {
      const resp = await fetch('/api/antigravity/logout', { method: 'POST' });
      const data = (await resp.json()) as { message?: string };
      setActionMsg(data.message || 'Signed out.');
      await fetchStatus();
    } catch (err) {
      setActionMsg(err instanceof Error ? `Could not sign out: ${err.message}` : 'Could not reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyAuthUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const flow = status?.loginFlow;
  const inFlow = flow && (flow.state === 'starting' || flow.state === 'waiting_for_code' || flow.state === 'verifying');
  const safeAuthUrl =
    flow?.authUrl && /^https:\/\//i.test(flow.authUrl) ? flow.authUrl : null;

  return (
    <div className="rounded-xl border border-[#232A36] bg-[#12161D] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-display text-base font-bold text-[#F2F4F8] sm:text-lg">
              Antigravity Google Account
            </h3>
            <span
              className={`text-xs font-medium ${
                status?.authenticated
                  ? 'text-emerald-400'
                  : inFlow
                  ? 'text-[#F59E0B]'
                  : 'text-[#98A2B3]'
              }`}
            >
              {loading
                ? 'Checking…'
                : status?.authenticated
                ? status.accountEmail
                  ? `Signed in · ${status.accountEmail}`
                  : 'Signed in'
                : inFlow
                ? 'Waiting for Google code'
                : status?.installed
                ? 'Signed out'
                : 'CLI not installed'}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#98A2B3]">
            {status?.installed
              ? `Uses agy login --no-browser inside the Linux shell so Google sign-in works cleanly on headless servers and Android ARM64 PRoot via Chrome Custom Tabs.${
                  status.version ? ` Detected ${status.version}.` : ''
                }`
              : 'Install Antigravity CLI first, then sign in with your Google account directly here without leaving the app.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchStatus()}
          title="Refresh Antigravity auth status"
          className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg border border-[#232A36] bg-[#090B0E] text-[#98A2B3] hover:text-[#F2F4F8]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Primary Action Row */}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {!status?.installed ? (
          <>
            {onInstallAgy && (
              <button
                type="button"
                onClick={onInstallAgy}
                className="flex min-h-[42px] items-center gap-2 rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Install Antigravity CLI</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onLaunchTerminal('curl -fsSL https://antigravity.google/cli/install.sh | bash')}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3.5 text-xs font-medium text-[#22D3EE] whitespace-nowrap hover:border-[#22D3EE]/50"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Run Installer in Terminal</span>
            </button>
          </>
        ) : status.authenticated ? (
          <>
            <button
              type="button"
              onClick={() => onLaunchTerminal('agy')}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#22D3EE] px-4 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Launch Antigravity TUI</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmLogout(true)}
              disabled={submitting}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3.5 text-xs font-medium text-[#98A2B3] whitespace-nowrap hover:border-red-500/50 hover:text-red-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </>
        ) : (
          <>
            {/* Official-style Sign in with Google button */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void startGoogleSignIn()}
              className="flex min-h-[42px] items-center gap-2.5 rounded-lg border border-[#323C4D] bg-white px-4 text-xs font-semibold text-[#1F2937] whitespace-nowrap shadow-sm transition-opacity hover:opacity-95 disabled:opacity-50"
            >
              <GoogleGIcon />
              <span>{inFlow ? 'Restart Google Sign-In' : 'Sign in with Google'}</span>
            </button>
            <button
              type="button"
              onClick={() => onLaunchTerminal('agy login --no-browser')}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3.5 text-xs font-medium text-[#22D3EE] whitespace-nowrap hover:border-[#22D3EE]/50"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Login in Terminal</span>
            </button>
            {inFlow && (
              <button
                type="button"
                onClick={() => void handleCancelLogin()}
                className="flex min-h-[42px] items-center gap-1 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#98A2B3] hover:text-[#F2F4F8]"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </>
        )}
      </div>

      {/* Interactive Headless Code Verification Panel */}
      {inFlow && (
        <div className="mt-4 space-y-3 border-t border-[#232A36] pt-4">
          {safeAuthUrl ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#F59E0B]">
                1. Open the Google authorization link below, sign in, and copy your verification code.
              </p>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#232A36] bg-[#090B0E] p-2.5">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#22D3EE]">
                  {safeAuthUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void copyAuthUrl(safeAuthUrl)}
                  className="flex min-h-[34px] shrink-0 items-center gap-1 rounded-md border border-[#232A36] bg-[#12161D] px-2.5 text-[11px] font-medium text-[#D1D5DB] hover:text-[#F2F4F8]"
                >
                  {copiedUrl ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
                </button>
                <a
                  href={safeAuthUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-[34px] shrink-0 items-center gap-1 rounded-md bg-[#22D3EE] px-2.5 text-[11px] font-semibold text-[#090B0E] hover:opacity-90"
                >
                  <span>Open</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#98A2B3]">Waiting for agy login --no-browser to emit the Google Sign-In URL…</p>
          )}

          <form onSubmit={handleSubmitCode} className="space-y-2">
            <label className="block text-xs font-medium text-[#F59E0B]">
              2. Paste the verification code from Google:
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="password"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder="Paste Google authorization code…"
                className="min-h-[42px] flex-1 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] placeholder-[#667085] focus:border-[#F59E0B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting || !codeInput.trim()}
                className="flex min-h-[42px] shrink-0 items-center justify-center rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90 disabled:opacity-40"
              >
                {flow.state === 'verifying' ? 'Verifying…' : 'Complete Sign-In'}
              </button>
            </div>
          </form>

          {!compact && flow.log.length > 0 && (
            <pre className="max-h-36 overflow-auto rounded-lg border border-[#232A36] bg-[#090B0E] p-3 font-mono text-[11px] leading-relaxed text-[#98A2B3]">
              {flow.log.join('\n')}
            </pre>
          )}
        </div>
      )}

      {(actionMsg || flow?.error) && (
        <p className="mt-3 text-xs text-[#F59E0B]">{actionMsg || flow?.error}</p>
      )}

      {/* Explicit Sign-Out Confirmation Modal */}
      {confirmLogout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm space-y-3 rounded-xl border border-[#232A36] bg-[#12161D] p-5">
            <h4 className="font-display text-lg font-bold text-[#F2F4F8]">Sign out of Antigravity?</h4>
            <p className="text-sm leading-relaxed text-[#98A2B3]">
              This runs <span className="font-mono text-[#D1D5DB]">agy logout</span> and clears cached Antigravity Google credentials on this host. You can sign back in anytime.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLogout(false)}
                className="min-h-[40px] rounded-lg border border-[#232A36] bg-[#090B0E] px-4 text-xs font-medium text-[#D1D5DB]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="min-h-[40px] rounded-lg bg-red-500 px-4 text-xs font-semibold text-white hover:bg-red-600"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
