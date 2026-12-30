"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  copyArtifactToPathAction,
  moveArtifactToPathAction,
} from "@/app/actions/library";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { WorkspaceArtifactWithVersionsDto } from "@/lib/canvas/types";
import { joinVfsPath, normalizeFolderPath } from "@/lib/canvas/vfs";

export function CopyMoveDialog({
  artifact,
  folders,
  mode,
  onComplete,
  onOpenChange,
  open,
  targetChatId = null,
}: {
  readonly artifact: {
    readonly id: string;
    readonly title: string;
    readonly folderPath: string;
    readonly fileName: string;
  } | null;
  readonly folders: readonly string[];
  readonly mode: "copy" | "move";
  readonly onComplete: (updated: WorkspaceArtifactWithVersionsDto) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly targetChatId?: string | null;
}) {
  const [folderPath, setFolderPath] = useState("/");
  const [fileName, setFileName] = useState("");
  const [conflict, setConflict] = useState<"rename" | "overwrite">("rename");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && artifact) {
      setFolderPath(artifact.folderPath || "/");
      setFileName(artifact.fileName || "");
      setConflict("rename");
      setError(null);
    }
  }, [artifact, open]);

  const folderOptions = Array.from(new Set(["/", ...folders])).sort((a, b) =>
    a.localeCompare(b),
  );

  const normalizedFolder = normalizeFolderPath(folderPath);
  const previewPath =
    normalizedFolder.ok && fileName.trim()
      ? joinVfsPath(normalizedFolder.path, fileName.trim())
      : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!artifact || !previewPath) {
      setError("Enter a valid destination folder and file name.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result =
        mode === "copy"
          ? await copyArtifactToPathAction({
              sourceArtifactId: artifact.id,
              toPath: previewPath,
              targetChatId,
              conflict,
            })
          : await moveArtifactToPathAction({
              artifactId: artifact.id,
              toPath: previewPath,
            });
      onComplete(result);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {mode === "copy" ? "Copy to Library path" : "Move to folder"}
          </DialogTitle>
          <DialogDescription>
            {mode === "copy"
              ? `Create a versioned copy of "${artifact?.title ?? "file"}" at a new virtual path.`
              : `Move or rename "${artifact?.title ?? "file"}" inside Postgres Library.`}
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-3 text-xs" onSubmit={(e) => void handleSubmit(e)}>
          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">
              Existing folder
            </label>
            <Select
              onValueChange={(value) => setFolderPath(value)}
              value={folderOptions.includes(folderPath) ? folderPath : undefined}
            >
              <SelectTrigger className="h-8 font-mono text-xs">
                <SelectValue placeholder="Choose folder…" />
              </SelectTrigger>
              <SelectContent>
                {folderOptions.map((path) => (
                  <SelectItem className="font-mono text-xs" key={path} value={path}>
                    {path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">
              Folder path (new folders are auto-created)
            </label>
            <Input
              className="h-8 font-mono text-xs"
              onChange={(event) => {
                setFolderPath(event.target.value);
                setError(null);
              }}
              placeholder="/projects/apollo"
              value={folderPath}
            />
          </div>

          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">
              File name
            </label>
            <Input
              className="h-8 font-mono text-xs"
              onChange={(event) => {
                setFileName(event.target.value);
                setError(null);
              }}
              placeholder="charter.md"
              value={fileName}
            />
          </div>

          {mode === "copy" ? (
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                If path already exists
              </label>
              <Select
                onValueChange={(value) =>
                  setConflict(value as "rename" | "overwrite")
                }
                value={conflict}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rename">
                    Rename automatically (e.g. file (2).md)
                  </SelectItem>
                  <SelectItem value="overwrite">
                    Overwrite as new version checkpoint
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {previewPath ? (
            <div className="rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
              → {previewPath}
            </div>
          ) : null}

          {error ? (
            <p className="text-[11px] text-destructive">{error}</p>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              onClick={() => onOpenChange(false)}
              size="xs"
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button disabled={submitting || !previewPath} size="xs" type="submit">
              {submitting
                ? mode === "copy"
                  ? "Copying…"
                  : "Moving…"
                : mode === "copy"
                  ? "Copy file"
                  : "Move file"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
