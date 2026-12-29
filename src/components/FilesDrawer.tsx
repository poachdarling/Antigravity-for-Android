import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, FileText, Folder, Save, X, Terminal } from 'lucide-react';
import type { WorkspaceFileEntry } from '../types';

interface FilesDrawerProps {
  open: boolean;
  onClose: () => void;
  onRunInTerminal: (cmd: string) => void;
}

export const FilesDrawer: React.FC<FilesDrawerProps> = ({ open, onClose, onRunInTerminal }) => {
  const [cwd, setCwd] = useState('.');
  const [entries, setEntries] = useState<WorkspaceFileEntry[]>([]);
  const [activeFile, setActiveFile] = useState<{ path: string; content: string; truncated: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const loadDir = useCallback(async (dir: string) => {
    setMessage('');
    try {
      const resp = await fetch(`/api/files?path=${encodeURIComponent(dir)}`);
      const data = (await resp.json()) as { currentPath?: string; entries?: WorkspaceFileEntry[]; error?: string };
      if (!resp.ok || data.error) {
        setMessage(data.error || `Unable to list directory (HTTP ${resp.status}).`);
        return;
      }
      setCwd(data.currentPath || '.');
      setEntries(data.entries || []);
    } catch (err) {
      setMessage(err instanceof Error ? `Network error: ${err.message}` : 'Unable to reach workspace file API.');
    }
  }, []);

  useEffect(() => {
    if (open) void loadDir(cwd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const openFile = async (relPath: string) => {
    setMessage('');
    try {
      const resp = await fetch(`/api/files/read?path=${encodeURIComponent(relPath)}`);
      const data = (await resp.json()) as { path?: string; content?: string; truncated?: boolean; error?: string };
      if (!resp.ok || data.error) {
        setMessage(data.error || `Unable to read file (HTTP ${resp.status}).`);
        return;
      }
      setActiveFile({
        path: data.path || relPath,
        content: data.content || '',
        truncated: Boolean(data.truncated),
      });
    } catch (err) {
      setMessage(err instanceof Error ? `Network error: ${err.message}` : 'Unable to read file.');
    }
  };

  const saveFile = async () => {
    if (!activeFile) return;
    setSaving(true);
    setMessage('');
    try {
      const resp = await fetch('/api/files/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: activeFile.path, content: activeFile.content }),
      });
      const data = (await resp.json()) as { error?: string; bytesWritten?: number };
      setMessage(!resp.ok || data.error ? data.error || `Save failed (HTTP ${resp.status}).` : `Saved ${data.bytesWritten ?? 0} bytes.`);
    } catch (err) {
      setMessage(err instanceof Error ? `Network error: ${err.message}` : 'Unable to save file.');
    } finally {
      setSaving(false);
    }
  };

  const goUp = () => {
    if (cwd === '.' || !cwd) return;
    const parts = cwd.split('/').filter(Boolean);
    parts.pop();
    void loadDir(parts.length ? parts.join('/') : '.');
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-[#232A36] bg-[#12161D]">
        <div className="flex items-center justify-between gap-2 border-b border-[#232A36] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {activeFile ? (
              <button
                type="button"
                onClick={() => setActiveFile(null)}
                className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#98A2B3] hover:bg-[#171C25] hover:text-[#F2F4F8]"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : cwd !== '.' ? (
              <button
                type="button"
                onClick={goUp}
                className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#98A2B3] hover:bg-[#171C25] hover:text-[#F2F4F8]"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : null}
            <span className="truncate font-mono text-xs font-semibold text-[#F2F4F8]">
              {activeFile ? activeFile.path : `workspace / ${cwd}`}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close files drawer"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[#98A2B3] hover:bg-[#171C25] hover:text-[#F2F4F8]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {message && (
          <div className="border-b border-[#232A36] bg-[#0D1015] px-4 py-2 text-xs text-[#22D3EE]">
            {message}
          </div>
        )}

        {activeFile ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <textarea
              value={activeFile.content}
              onChange={(e) => setActiveFile({ ...activeFile, content: e.target.value })}
              spellCheck={false}
              className="flex-1 resize-none bg-[#090B0E] p-4 font-mono text-xs leading-relaxed text-[#E5E7EB] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 border-t border-[#232A36] px-4 py-3">
              <button
                type="button"
                onClick={() => {
                  const quoted = `'${activeFile.path.replace(/'/g, "'\\''")}'`;
                  onRunInTerminal(`ls -la ${quoted} && echo "---" && head -n 40 ${quoted}`);
                  onClose();
                }}
                className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#22D3EE] whitespace-nowrap hover:border-[#22D3EE]/50"
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>Inspect in Terminal</span>
              </button>
              <button
                type="button"
                disabled={saving || activeFile.truncated}
                onClick={() => void saveFile()}
                className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#090B0E] disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving…' : 'Save'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 divide-y divide-[#232A36]/60 overflow-y-auto">
            {entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => (entry.type === 'directory' ? void loadDir(entry.path) : void openFile(entry.path))}
                className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-[#171C25]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {entry.type === 'directory' ? (
                    <Folder className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-[#98A2B3]" />
                  )}
                  <span className="truncate font-mono text-xs text-[#F2F4F8]">{entry.name}</span>
                </div>
                {entry.type === 'file' && (
                  <span className="shrink-0 font-mono text-[11px] text-[#667085]">
                    {entry.size > 1024 ? `${(entry.size / 1024).toFixed(1)} KB` : `${entry.size} B`}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
