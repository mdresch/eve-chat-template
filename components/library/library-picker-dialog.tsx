"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2Icon, SearchIcon } from "lucide-react";
import { attachLibraryArtifactToChatAction } from "@/app/actions/library";
import { CANVAS_KIND_REGISTRY } from "@/components/canvas/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { WorkspaceArtifactWithVersionsDto } from "@/lib/canvas/types";
import type { VfsFileDto } from "@/lib/db/vfs";

export function LibraryPickerDialog({
  chatId,
  mode = "open",
  onAttach,
  onOpenChange,
  onPicked,
  open,
}: {
  readonly chatId?: string;
  readonly mode?: "open" | "attach";
  readonly onAttach?: (file: VfsFileDto) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPicked?: (artifact: WorkspaceArtifactWithVersionsDto) => void;
  readonly open: boolean;
}) {
  const [files, setFiles] = useState<VfsFileDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch("/api/library?recursive=true", {
          signal: controller.signal,
        });
        if (!res.ok) {
          setError("Failed to load Library files.");
          return;
        }
        const data = (await res.json()) as { readonly files?: VfsFileDto[] };
        setFiles(data.files ?? []);
      } catch {
        if (!controller.signal.aborted) {
          setError("Failed to load Library files.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();
    return () => controller.abort();
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) =>
        f.title.toLowerCase().includes(q) ||
        f.fullPath.toLowerCase().includes(q) ||
        f.kind.toLowerCase().includes(q),
    );
  }, [files, query]);

  const handlePick = async (file: VfsFileDto, actionMode: "copy" | "move") => {
    if (mode === "attach") {
      onAttach?.(file);
      onOpenChange(false);
      return;
    }
    if (!chatId) {
      setError("Open a chat first to copy files into it.");
      return;
    }
    setBusyId(file.id);
    setError(null);
    try {
      const artifact = await attachLibraryArtifactToChatAction({
        artifactId: file.id,
        chatId,
        mode: actionMode,
      });
      onPicked?.(artifact);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open file.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[80vh] overflow-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {mode === "attach" ? "Attach from Library" : "Open from Library"}
          </DialogTitle>
          <DialogDescription>
            {mode === "attach"
              ? "Reference a virtual file from your Postgres Library in this message without copying it."
              : "Attach or copy a virtual file from your Postgres Library into this chat."}
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-8 text-xs"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by title, path, or kind…"
            value={query}
          />
        </div>

        {error ? <p className="text-xs text-destructive">{error}</p> : null}

        <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
              <Loader2Icon className="mr-2 size-4 animate-spin" />
              Loading Library…
            </div>
          ) : filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              No matching files found in Library.
            </p>
          ) : (
            filtered.map((file) => {
              const reg = CANVAS_KIND_REGISTRY[file.kind];
              const isBusy = busyId === file.id;
              return (
                <div
                  className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-2 text-xs hover:bg-muted/40"
                  key={file.id}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Badge className="px-1.5 py-0 text-[9px]" variant="secondary">
                        {reg.shortLabel}
                      </Badge>
                      <span className="truncate font-medium">{file.title}</span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                      {file.fullPath} · v{file.versionNumber}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {mode === "attach" ? (
                      <Button
                        disabled={isBusy}
                        onClick={() => void handlePick(file, "move")}
                        size="xs"
                        type="button"
                        variant="secondary"
                      >
                        Attach
                      </Button>
                    ) : (
                      <>
                        <Button
                          disabled={isBusy}
                          onClick={() => void handlePick(file, "copy")}
                          size="xs"
                          type="button"
                          variant="secondary"
                        >
                          Copy
                        </Button>
                        <Button
                          disabled={isBusy}
                          onClick={() => void handlePick(file, "move")}
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          Attach
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
