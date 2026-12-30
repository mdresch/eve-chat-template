"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronRightIcon,
  ContainerIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  FolderInputIcon,
  FolderTreeIcon,
  MessageSquareIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import {
  checkpointArtifactAction,
  deleteArtifactAction,
  renameArtifactAction,
  restoreArtifactVersionAction,
  saveWorkingArtifactAction,
} from "@/app/actions/artifacts";
import { createChatAction } from "@/app/actions/chat";
import {
  attachLibraryArtifactToChatAction,
  createFolderAction,
  createLibraryArtifactAction,
  deleteFolderAction,
  moveArtifactToPathAction,
  renameOrMoveFolderAction,
  updateArtifactVfsMetaAction,
} from "@/app/actions/library";
import { useChatShell } from "@/app/_components/chat-shell-context";
import { CanvasHost, type CanvasSaveState } from "@/components/canvas/canvas-host";
import {
  CANVAS_KIND_LIST,
  CANVAS_KIND_REGISTRY,
} from "@/components/canvas/registry";
import { CopyMoveDialog } from "@/components/library/copy-move-dialog";
import { FolderTree } from "@/components/library/folder-tree";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import type {
  WorkspaceArtifactContent,
  WorkspaceArtifactKind,
  WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import {
  getCanvasStarterTemplateById,
  getCanvasStarterTemplatesByKind,
  type CanvasTemplateKind,
} from "@/lib/canvas/starter-templates";
import {
  isDescendantFolderPath,
  joinVfsPath,
  normalizeFilePath,
  normalizeFolderPath,
} from "@/lib/canvas/vfs";
import type { VfsFileDto, VfsFolderDto } from "@/lib/db/vfs";
import { cn } from "@/lib/utils";

const AUTOSAVE_DEBOUNCE_MS = 800;

function LibraryPathQuerySync({
  onPathParam,
}: {
  readonly onPathParam: (path: string) => void;
}) {
  const searchParams = useSearchParams();
  const pathParam = searchParams.get("path")?.trim() ?? "";

  useEffect(() => {
    if (pathParam) {
      onPathParam(pathParam);
    }
  }, [onPathParam, pathParam]);

  return null;
}

export function LibraryWorkspace({
  initialFiles,
  initialFolders,
  migrationRequired = false,
}: {
  readonly initialFiles: readonly VfsFileDto[];
  readonly initialFolders: readonly VfsFolderDto[];
  readonly migrationRequired?: boolean;
}) {
  const router = useRouter();
  const { chats, setActiveChatId, touchChat } = useChatShell();

  const [folders, setFolders] = useState<VfsFolderDto[]>([...initialFolders]);
  const [files, setFiles] = useState<VfsFileDto[]>([...initialFiles]);
  const [activeFolderPath, setActiveFolderPath] = useState("/");
  const [starredOnly, setStarredOnly] = useState(false);
  const [kindFilter, setKindFilter] = useState<WorkspaceArtifactKind | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [selectedArtifact, setSelectedArtifact] =
    useState<WorkspaceArtifactWithVersionsDto | null>(null);
  const [saveState, setSaveState] = useState<CanvasSaveState>("idle");
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    artifactId: string;
    content: WorkspaceArtifactContent;
    summary?: string;
  } | null>(null);

  const [copyMoveTarget, setCopyMoveTarget] = useState<{
    readonly artifact: {
      readonly id: string;
      readonly title: string;
      readonly folderPath: string;
      readonly fileName: string;
    };
    readonly mode: "copy" | "move";
  } | null>(null);

  const [attachTarget, setAttachTarget] = useState<VfsFileDto | null>(null);
  const [deepLinkPath, setDeepLinkPath] = useState<string | null>(null);
  const handledDeepLinkRef = useRef<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [dragOverUpload, setDragOverUpload] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [sandboxMode, setSandboxMode] = useState<"to" | "from">("to");
  const [sandboxVfsPath, setSandboxVfsPath] = useState("/");
  const [sandboxRemotePath, setSandboxRemotePath] = useState("/workspace");
  const [sandboxChatId, setSandboxChatId] = useState<string>("auto");
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [sandboxMessage, setSandboxMessage] = useState<string | null>(null);

  const refreshTree = useCallback(async () => {
    try {
      const res = await fetch("/api/library?recursive=true");
      if (!res.ok) return;
      const data = (await res.json()) as {
        readonly folders?: VfsFolderDto[];
        readonly files?: VfsFileDto[];
      };
      setFolders(data.folders ?? []);
      setFiles(data.files ?? []);
    } catch {
      // Keep current view on transient errors.
    }
  }, []);

  const openArtifactById = useCallback(async (artifactId: string) => {
    setError(null);
    try {
      const res = await fetch(
        `/api/library/artifact?id=${encodeURIComponent(artifactId)}`,
      );
      if (!res.ok) {
        setError("Failed to open artifact.");
        return;
      }
      const data = (await res.json()) as {
        readonly artifact?: WorkspaceArtifactWithVersionsDto;
      };
      if (data.artifact) {
        setSelectedArtifact(data.artifact);
        setSaveState("idle");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open artifact.");
    }
  }, []);

  const uploadLocalFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const filesArr = Array.from(fileList);
      if (filesArr.length === 0) return;
      setImporting(true);
      setError(null);
      setImportNotice(null);
      try {
        const formData = new FormData();
        formData.set("targetFolder", activeFolderPath);
        formData.set("conflict", "rename");
        for (const f of filesArr) {
          formData.append("files", f);
          const rel =
            (f as File & { webkitRelativePath?: string }).webkitRelativePath ||
            f.name;
          formData.append("relativePaths", rel);
        }
        const res = await fetch("/api/library/import", {
          method: "POST",
          body: formData,
        });
        const data = (await res.json()) as {
          readonly imported?: { readonly id: string; readonly fullPath: string }[];
          readonly skipped?: string[];
          readonly errors?: string[];
          readonly error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? "Import failed.");
          return;
        }
        const count = data.imported?.length ?? 0;
        const skippedCount = data.skipped?.length ?? 0;
        const errCount = data.errors?.length ?? 0;
        setImportNotice(
          `Imported ${count} file${count === 1 ? "" : "s"}${skippedCount > 0 ? `, ${skippedCount} skipped` : ""}${errCount > 0 ? `, ${errCount} failed` : ""}.`,
        );
        if (errCount > 0 && data.errors?.[0]) {
          setError(data.errors[0]);
        }
        await refreshTree();
        if (count === 1 && data.imported?.[0]) {
          void openArtifactById(data.imported[0].id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Import failed.");
      } finally {
        setImporting(false);
      }
    },
    [activeFolderPath, openArtifactById, refreshTree],
  );

  const handleSandboxSubmit = async () => {
    setSandboxBusy(true);
    setSandboxMessage(null);
    setError(null);
    try {
      const chatPayload = sandboxChatId !== "auto" ? { chatId: sandboxChatId } : {};
      if (sandboxMode === "to") {
        const res = await fetch("/api/library/copy-to-sandbox", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fromPath: sandboxVfsPath,
            sandboxPath: sandboxRemotePath || undefined,
            ...chatPayload,
          }),
        });
        const data = (await res.json()) as {
          readonly backend?: string;
          readonly sandboxId?: string;
          readonly written?: { readonly sandboxPath: string }[];
          readonly error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? "Failed to copy to sandbox.");
          return;
        }
        setSandboxMessage(
          `Copied ${data.written?.length ?? 0} file(s) to ${data.backend ?? "sandbox"} (${data.sandboxId ?? ""}).`,
        );
      } else {
        const res = await fetch("/api/library/copy-from-sandbox", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sandboxPath: sandboxRemotePath,
            toPath: sandboxVfsPath,
            conflict: "rename",
            ...chatPayload,
          }),
        });
        const data = (await res.json()) as {
          readonly artifact?: WorkspaceArtifactWithVersionsDto;
          readonly error?: string;
        };
        if (!res.ok || !data.artifact) {
          setError(data.error ?? "Failed to import from sandbox.");
          return;
        }
        setSandboxMessage(`Imported into ${data.artifact.folderPath}/${data.artifact.fileName}.`);
        setSelectedArtifact(data.artifact);
        await refreshTree();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sandbox transfer failed.");
    } finally {
      setSandboxBusy(false);
    }
  };

  // Honor ?path=... deep link (file or folder).
  useEffect(() => {
    if (!deepLinkPath || handledDeepLinkRef.current === deepLinkPath) return;
    handledDeepLinkRef.current = deepLinkPath;

    const matchFile = files.find(
      (f) => f.fullPath.toLowerCase() === deepLinkPath.toLowerCase(),
    );
    if (matchFile) {
      setActiveFolderPath(matchFile.folderPath);
      void openArtifactById(matchFile.id);
      return;
    }

    const asFolder = normalizeFolderPath(deepLinkPath);
    if (asFolder.ok && folders.some((f) => f.path === asFolder.path)) {
      setActiveFolderPath(asFolder.path);
      return;
    }

    const asFile = normalizeFilePath(deepLinkPath);
    if (asFile.ok) {
      setActiveFolderPath(asFile.folderPath);
    }
  }, [deepLinkPath, files, folders, openArtifactById]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((file) => {
      if (starredOnly && !file.starred) return false;
      if (!starredOnly && !q && activeFolderPath !== "/") {
        if (file.folderPath !== activeFolderPath) return false;
      } else if (!starredOnly && !q && activeFolderPath === "/") {
        // Show all files directly under "/" or descendants? Show direct children of "/" so folders feel real.
        if (file.folderPath !== "/") return false;
      } else if (
        !starredOnly &&
        q &&
        activeFolderPath !== "/" &&
        !isDescendantFolderPath(file.folderPath, activeFolderPath)
      ) {
        return false;
      }

      if (kindFilter !== "all" && file.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        file.title.toLowerCase().includes(q) ||
        file.fileName.toLowerCase().includes(q) ||
        file.fullPath.toLowerCase().includes(q) ||
        file.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [activeFolderPath, files, kindFilter, searchQuery, starredOnly]);

  const childFolders = useMemo(() => {
    if (starredOnly || searchQuery.trim()) return [];
    return folders.filter((f) => f.parentPath === activeFolderPath);
  }, [activeFolderPath, folders, searchQuery, starredOnly]);

  const breadcrumbs = useMemo(() => {
    if (activeFolderPath === "/") return [{ label: "/", path: "/" }];
    const parts = activeFolderPath.slice(1).split("/");
    return [
      { label: "/", path: "/" },
      ...parts.map((part, idx) => ({
        label: part,
        path: `/${parts.slice(0, idx + 1).join("/")}`,
      })),
    ];
  }, [activeFolderPath]);

  const flushPendingSave = useCallback(async () => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const payload = pendingSaveRef.current;
    if (!payload) return;
    pendingSaveRef.current = null;

    setSaveState("saving");
    try {
      const updated = await saveWorkingArtifactAction(payload);
      setSelectedArtifact(updated);
      setSaveState("saved");
      void refreshTree();
    } catch (err) {
      setSaveState("error");
      setError(err instanceof Error ? err.message : "Save failed.");
    }
  }, [refreshTree]);

  const handleChangeContent = useCallback(
    (artifactId: string, content: WorkspaceArtifactContent, summary?: string) => {
      setSelectedArtifact((prev) => {
        if (!prev || prev.id !== artifactId) return prev;
        const activeVer =
          prev.versions.find((v) => v.id === prev.activeVersionId) ??
          prev.versions[0];
        if (!activeVer) return prev;
        return {
          ...prev,
          versions: prev.versions.map((v) =>
            v.id === activeVer.id ? { ...v, content } : v,
          ),
        };
      });
      pendingSaveRef.current = { artifactId, content, summary };
      setSaveState("saving");
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = setTimeout(() => {
        void flushPendingSave();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [flushPendingSave],
  );

  const handleCreateArtifact = async (kind: WorkspaceArtifactKind) => {
    const reg = CANVAS_KIND_REGISTRY[kind];
    setError(null);
    try {
      const created = await createLibraryArtifactAction({
        folderPath: activeFolderPath,
        kind,
        title: `Untitled ${reg.label}`,
      });
      setSelectedArtifact(created);
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create file.");
    }
  };

  const handleCreateFromTemplate = async (templateId: string) => {
    const tpl = getCanvasStarterTemplateById(templateId);
    if (!tpl) return;
    setError(null);
    try {
      const created = await createLibraryArtifactAction({
        folderPath: activeFolderPath,
        kind: tpl.kind,
        title: tpl.defaultTitle,
        templateId: tpl.id,
      });
      setSelectedArtifact(created);
      await refreshTree();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to create file from template.",
      );
    }
  };

  const handleCreateFolder = async (path: string) => {
    setError(null);
    try {
      const folder = await createFolderAction(path);
      await refreshTree();
      setActiveFolderPath(folder.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create folder.");
    }
  };

  const handleRenameFolder = async (fromPath: string, toPath: string) => {
    setError(null);
    try {
      const res = await renameOrMoveFolderAction({ fromPath, toPath });
      if (activeFolderPath === fromPath || isDescendantFolderPath(activeFolderPath, fromPath)) {
        setActiveFolderPath(res.toPath);
      }
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename folder.");
    }
  };

  const handleDeleteFolder = async (
    path: string,
    mode: "move-to-root" | "delete-recursive",
  ) => {
    setError(null);
    try {
      await deleteFolderAction({ path, mode });
      if (isDescendantFolderPath(activeFolderPath, path)) {
        setActiveFolderPath("/");
      }
      if (
        mode === "delete-recursive" &&
        selectedArtifact &&
        isDescendantFolderPath(selectedArtifact.folderPath ?? "/", path)
      ) {
        setSelectedArtifact(null);
      }
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete folder.");
    }
  };

  const handleDropArtifactOnFolder = async (
    artifactId: string,
    targetFolderPath: string,
  ) => {
    const file = files.find((f) => f.id === artifactId);
    if (!file || file.folderPath === targetFolderPath) return;
    setError(null);
    try {
      const moved = await moveArtifactToPathAction({
        artifactId,
        toPath: joinVfsPath(targetFolderPath, file.fileName),
      });
      if (selectedArtifact?.id === moved.id) {
        setSelectedArtifact(moved);
      }
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to move file.");
    }
  };

  const handleToggleStar = async (file: VfsFileDto) => {
    try {
      await updateArtifactVfsMetaAction({
        artifactId: file.id,
        starred: !file.starred,
      });
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update star.");
    }
  };

  const handleDeleteArtifact = async (artifactId: string) => {
    try {
      await deleteArtifactAction(artifactId);
      if (selectedArtifact?.id === artifactId) setSelectedArtifact(null);
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete file.");
    }
  };

  const handleAttachToChat = async (
    file: VfsFileDto,
    chatId: string | "new",
    mode: "copy" | "move",
  ) => {
    setError(null);
    try {
      let targetChatId = chatId;
      if (targetChatId === "new") {
        const created = await createChatAction({});
        touchChat({ ...created, status: "ready" });
        targetChatId = created.id;
      }
      const attached = await attachLibraryArtifactToChatAction({
        artifactId: file.id,
        chatId: targetChatId,
        mode,
      });
      setAttachTarget(null);
      setActiveChatId(targetChatId);
      router.push(
        `/chat/${targetChatId}?artifact=${encodeURIComponent(attached.id)}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to attach to chat.");
    }
  };

  const folderPaths = useMemo(() => folders.map((f) => f.path), [folders]);

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-14 md:pt-0">
      <Suspense fallback={null}>
        <LibraryPathQuerySync onPathParam={setDeepLinkPath} />
      </Suspense>

      {migrationRequired ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200">
          Library database migration (`0007_workspace_filesystem`) is not applied yet. Run{" "}
          <code className="rounded bg-background/60 px-1 py-0.5 font-mono">
            pnpm db:migrate
          </code>{" "}
          to enable folders and paths.
        </div>
      ) : null}

      {importNotice ? (
        <div className="flex items-center justify-between border-b border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-xs text-emerald-800 dark:text-emerald-200">
          <span>{importNotice}</span>
          <button
            className="cursor-pointer underline"
            onClick={() => setImportNotice(null)}
            type="button"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center justify-between border-b border-destructive/40 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
          <span>{error}</span>
          <button
            className="cursor-pointer underline"
            onClick={() => setError(null)}
            type="button"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Folder tree */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-muted/15 p-3 md:flex">
          <div className="mb-3 flex items-center gap-2 px-1">
            <FolderTreeIcon className="size-4 text-muted-foreground" />
            <h1 className="text-sm font-semibold">Library</h1>
          </div>

          <button
            className={cn(
              "mb-3 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors",
              starredOnly
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
            onClick={() => setStarredOnly((prev) => !prev)}
            type="button"
          >
            <StarIcon className="size-3.5" />
            Starred ({files.filter((f) => f.starred).length})
          </button>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <FolderTree
              activeFolderPath={activeFolderPath}
              files={files}
              folders={folders}
              onCreateFolder={handleCreateFolder}
              onDeleteFolder={handleDeleteFolder}
              onDropArtifactOnFolder={handleDropArtifactOnFolder}
              onRenameFolder={handleRenameFolder}
              onSelectFolder={(path) => {
                setStarredOnly(false);
                setActiveFolderPath(path);
              }}
            />
          </div>
        </aside>

        {/* Center: File list & controls */}
        <section
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col bg-background",
            selectedArtifact && "hidden lg:flex lg:max-w-md lg:border-r lg:border-border",
            dragOverUpload && "ring-2 ring-inset ring-foreground/40 bg-muted/20",
          )}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setDragOverUpload(false);
            }
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              setDragOverUpload(true);
            }
          }}
          onDrop={(event) => {
            setDragOverUpload(false);
            if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
              event.preventDefault();
              void uploadLocalFiles(event.dataTransfer.files);
            }
          }}
        >
          {/* Hidden local upload inputs */}
          <input
            className="hidden"
            multiple
            onChange={(event) => {
              if (event.target.files) {
                void uploadLocalFiles(event.target.files);
                event.target.value = "";
              }
            }}
            ref={fileInputRef}
            type="file"
          />
          <input
            className="hidden"
            multiple
            onChange={(event) => {
              if (event.target.files) {
                void uploadLocalFiles(event.target.files);
                event.target.value = "";
              }
            }}
            ref={(el) => {
              folderInputRef.current = el;
              if (el) {
                el.setAttribute("webkitdirectory", "");
              }
            }}
            type="file"
          />
          {/* Breadcrumb + primary actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-2.5">
            <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto font-mono text-xs">
              {starredOnly ? (
                <span className="font-sans font-medium text-foreground">
                  Starred files
                </span>
              ) : (
                breadcrumbs.map((crumb, idx) => (
                  <span className="flex shrink-0 items-center gap-1" key={crumb.path}>
                    {idx > 0 ? (
                      <ChevronRightIcon className="size-3 text-muted-foreground" />
                    ) : null}
                    <button
                      className={cn(
                        "cursor-pointer rounded px-1 py-0.5 transition-colors hover:bg-muted",
                        idx === breadcrumbs.length - 1
                          ? "font-medium text-foreground"
                          : "text-muted-foreground",
                      )}
                      onClick={() => setActiveFolderPath(crumb.path)}
                      type="button"
                    >
                      {crumb.label}
                    </button>
                  </span>
                ))
              )}
            </nav>

            <div className="flex shrink-0 items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={importing} size="xs" type="button" variant="outline">
                    <UploadIcon className="size-3" />
                    {importing ? "Importing…" : "Import"}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                    Import files…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => folderInputRef.current?.click()}>
                    Import folder…
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setSandboxMode("from");
                      setSandboxRemotePath("/workspace/");
                      setSandboxVfsPath(
                        activeFolderPath === "/" ? "/imported.md" : `${activeFolderPath}/imported.md`,
                      );
                      setSandboxMessage(null);
                      setSandboxOpen(true);
                    }}
                  >
                    <ContainerIcon className="size-3.5" />
                    From sandbox…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="xs" type="button" variant="outline">
                    <DownloadIcon className="size-3" />
                    Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem asChild>
                    <a href={`/api/library/export?path=${encodeURIComponent(activeFolderPath)}`}>
                      <DownloadIcon className="size-3.5" />
                      Download folder (.zip)
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setSandboxMode("to");
                      setSandboxVfsPath(activeFolderPath);
                      setSandboxRemotePath("/workspace");
                      setSandboxMessage(null);
                      setSandboxOpen(true);
                    }}
                  >
                    <ContainerIcon className="size-3.5" />
                    Copy folder to sandbox…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="xs" type="button">
                    <PlusIcon className="size-3" />
                    New
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {CANVAS_KIND_LIST.map((reg) => {
                    const Icon = reg.icon;
                    return (
                      <DropdownMenuItem
                        key={reg.kind}
                        onSelect={() => void handleCreateArtifact(reg.kind)}
                      >
                        <Icon className="size-3.5 text-muted-foreground" />
                        {reg.label}
                      </DropdownMenuItem>
                    );
                  })}
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      From template
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-64">
                      {(
                        [
                          ["document", "Documents"],
                          ["sheet", "Spreadsheets"],
                          ["slides", "Slides"],
                        ] as readonly [CanvasTemplateKind, string][]
                      ).map(([tplKind, groupLabel], groupIdx) => {
                        const groupTemplates =
                          getCanvasStarterTemplatesByKind(tplKind);
                        const GroupIcon = CANVAS_KIND_REGISTRY[tplKind].icon;
                        return (
                          <div key={tplKind}>
                            {groupIdx > 0 ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuLabel className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                              <GroupIcon className="size-3" />
                              {groupLabel}
                            </DropdownMenuLabel>
                            {groupTemplates.map((tpl) => (
                              <DropdownMenuItem
                                key={tpl.id}
                                onSelect={() =>
                                  void handleCreateFromTemplate(tpl.id)
                                }
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-medium">
                                    {tpl.label}
                                  </div>
                                  <div className="truncate text-[11px] text-muted-foreground">
                                    {tpl.description}
                                  </div>
                                </div>
                              </DropdownMenuItem>
                            ))}
                          </div>
                        );
                      })}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Search & kind filter */}
          <div className="space-y-2 border-b border-border/60 px-3 py-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search title, path, or tag…"
                value={searchQuery}
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(["all", ...CANVAS_KIND_LIST.map((k) => k.kind)] as const).map(
                (kind) => (
                  <button
                    className={cn(
                      "cursor-pointer rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
                      kindFilter === kind
                        ? "border-foreground/40 bg-foreground text-background"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                    key={kind}
                    onClick={() => setKindFilter(kind)}
                    type="button"
                  >
                    {kind === "all" ? "All" : CANVAS_KIND_REGISTRY[kind].shortLabel}
                  </button>
                ),
              )}
            </div>
          </div>

          {/* Child folders + file rows */}
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {childFolders.length > 0 ? (
              <div className="mb-2 space-y-1">
                {childFolders.map((folder) => (
                  <button
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-left text-xs hover:bg-muted/50"
                    key={folder.id}
                    onClick={() => setActiveFolderPath(folder.path)}
                    type="button"
                  >
                    <FolderTreeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-mono">{folder.name}/</span>
                  </button>
                ))}
              </div>
            ) : null}

            {visibleFiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-muted-foreground">
                <p>No files in this folder yet.</p>
                <Button
                  onClick={() => void handleCreateArtifact("document")}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <PlusIcon className="size-3" />
                  New Document
                </Button>
              </div>
            ) : (
              <div className="space-y-1">
                {visibleFiles.map((file) => {
                  const reg = CANVAS_KIND_REGISTRY[file.kind];
                  const Icon = reg.icon;
                  const isSelected = selectedArtifact?.id === file.id;

                  return (
                    <div
                      className={cn(
                        "group flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors",
                        isSelected
                          ? "border-foreground/35 bg-muted/50"
                          : "border-border/60 hover:border-foreground/20 hover:bg-muted/30",
                      )}
                      draggable
                      key={file.id}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(
                          "application/x-eve-artifact-id",
                          file.id,
                        );
                      }}
                    >
                      <button
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                        onClick={() => void openArtifactById(file.id)}
                        type="button"
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium text-foreground">
                              {file.title}
                            </span>
                            <Badge className="px-1 py-0 text-[9px]" variant="secondary">
                              {reg.shortLabel}
                            </Badge>
                          </div>
                          <p className="truncate font-mono text-[10px] text-muted-foreground">
                            {file.fullPath} · v{file.versionNumber}
                          </p>
                        </div>
                      </button>

                      <button
                        aria-label={file.starred ? "Unstar file" : "Star file"}
                        className="shrink-0 cursor-pointer p-1 text-muted-foreground hover:text-amber-500"
                        onClick={() => void handleToggleStar(file)}
                        type="button"
                      >
                        <StarIcon
                          className={cn(
                            "size-3.5",
                            file.starred && "fill-amber-400 text-amber-500",
                          )}
                        />
                      </button>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            aria-label="File actions"
                            className="shrink-0 cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                            type="button"
                          >
                            <EllipsisIcon className="size-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem
                            onSelect={() => void openArtifactById(file.id)}
                          >
                            Open in editor
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              setCopyMoveTarget({
                                mode: "copy",
                                artifact: {
                                  id: file.id,
                                  title: file.title,
                                  folderPath: file.folderPath,
                                  fileName: file.fileName,
                                },
                              })
                            }
                          >
                            <CopyIcon className="size-3.5" />
                            Copy to path…
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              setCopyMoveTarget({
                                mode: "move",
                                artifact: {
                                  id: file.id,
                                  title: file.title,
                                  folderPath: file.folderPath,
                                  fileName: file.fileName,
                                },
                              })
                            }
                          >
                            <FolderInputIcon className="size-3.5" />
                            Move to folder…
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setAttachTarget(file)}>
                            <MessageSquareIcon className="size-3.5" />
                            Attach to chat…
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <a href={`/api/library/export?artifactId=${encodeURIComponent(file.id)}`}>
                              <DownloadIcon className="size-3.5" />
                              Download file
                            </a>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              setSandboxMode("to");
                              setSandboxVfsPath(file.fullPath);
                              setSandboxRemotePath(`/workspace/${file.fileName}`);
                              setSandboxMessage(null);
                              setSandboxOpen(true);
                            }}
                          >
                            <ContainerIcon className="size-3.5" />
                            Copy to sandbox…
                          </DropdownMenuItem>
                          {file.chatId ? (
                            <DropdownMenuItem asChild>
                              <Link
                                href={`/chat/${file.chatId}?artifact=${encodeURIComponent(file.id)}`}
                              >
                                Open linked chat
                              </Link>
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => void handleDeleteArtifact(file.id)}
                            variant="destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right: Inline CanvasHost editor */}
        {selectedArtifact ? (
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            <CanvasHost
              activeArtifactId={selectedArtifact.id}
              artifacts={[selectedArtifact]}
              expanded={false}
              onChangeContent={handleChangeContent}
              onCheckpoint={async (artifactId) => {
                await flushPendingSave();
                const ver =
                  selectedArtifact.versions.find(
                    (v) => v.id === selectedArtifact.activeVersionId,
                  ) ?? selectedArtifact.versions[0];
                if (!ver) return;
                const updated = await checkpointArtifactAction({
                  artifactId,
                  content: ver.content,
                  summary: "Library checkpoint",
                });
                setSelectedArtifact(updated);
                void refreshTree();
              }}
              onClose={() => setSelectedArtifact(null)}
              onCopyArtifactToLibrary={(art) =>
                setCopyMoveTarget({
                  mode: "copy",
                  artifact: {
                    id: art.id,
                    title: art.title,
                    folderPath: art.folderPath ?? "/",
                    fileName: art.fileName ?? "",
                  },
                })
              }
              onCreateArtifact={handleCreateArtifact}
              onDeleteArtifact={handleDeleteArtifact}
              onMoveArtifact={(art) =>
                setCopyMoveTarget({
                  mode: "move",
                  artifact: {
                    id: art.id,
                    title: art.title,
                    folderPath: art.folderPath ?? "/",
                    fileName: art.fileName ?? "",
                  },
                })
              }
              onRenameArtifact={async (artifactId, title) => {
                const updated = await renameArtifactAction({ artifactId, title });
                setSelectedArtifact(updated);
                void refreshTree();
              }}
              onRestoreVersion={async (artifactId, versionId) => {
                const updated = await restoreArtifactVersionAction({
                  artifactId,
                  versionId,
                });
                setSelectedArtifact(updated);
                void refreshTree();
              }}
              onSelectArtifact={() => {}}
              onToggleExpand={() => {}}
              saveState={saveState}
            />
          </section>
        ) : null}
      </div>

      {/* Copy / Move Dialog */}
      <CopyMoveDialog
        artifact={copyMoveTarget?.artifact ?? null}
        folders={folderPaths}
        mode={copyMoveTarget?.mode ?? "copy"}
        onComplete={(updated) => {
          setSelectedArtifact(updated);
          void refreshTree();
        }}
        onOpenChange={(open) => {
          if (!open) setCopyMoveTarget(null);
        }}
        open={Boolean(copyMoveTarget)}
      />

      {/* Attach to chat Dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setAttachTarget(null);
        }}
        open={Boolean(attachTarget)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Attach to Chat</DialogTitle>
            <DialogDescription>
              Open <span className="font-mono">{attachTarget?.fullPath}</span> in a
              new or existing chat session.
            </DialogDescription>
          </DialogHeader>
          {attachTarget ? (
            <div className="space-y-2 text-xs">
              <Button
                className="w-full justify-start"
                onClick={() => void handleAttachToChat(attachTarget, "new", "copy")}
                size="sm"
                type="button"
              >
                <PlusIcon className="size-3.5" />
                Copy into a new chat
              </Button>
              <div className="max-h-56 space-y-1 overflow-y-auto pt-1">
                {chats.slice(0, 10).map((chat) => (
                  <div
                    className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5"
                    key={chat.id}
                  >
                    <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        onClick={() =>
                          void handleAttachToChat(attachTarget, chat.id, "copy")
                        }
                        size="xs"
                        type="button"
                        variant="secondary"
                      >
                        Copy
                      </Button>
                      <Button
                        onClick={() =>
                          void handleAttachToChat(attachTarget, chat.id, "move")
                        }
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Move
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Sandbox Transfer Dialog */}
      <Dialog onOpenChange={setSandboxOpen} open={sandboxOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {sandboxMode === "to" ? "Copy to Sandbox" : "Import from Sandbox"}
            </DialogTitle>
            <DialogDescription>
              {sandboxMode === "to"
                ? "Materialize a virtual file or folder into your active Docker or Hyper-V MXC sandbox."
                : "Read a file from your active sandbox and save it as a versioned Postgres Library artifact."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="flex gap-1 rounded-md border border-border/70 p-0.5">
              <Button
                className="flex-1 text-[11px]"
                onClick={() => {
                  setSandboxMode("to");
                  setSandboxMessage(null);
                }}
                size="xs"
                type="button"
                variant={sandboxMode === "to" ? "secondary" : "ghost"}
              >
                Copy to sandbox
              </Button>
              <Button
                className="flex-1 text-[11px]"
                onClick={() => {
                  setSandboxMode("from");
                  setSandboxMessage(null);
                }}
                size="xs"
                type="button"
                variant={sandboxMode === "from" ? "secondary" : "ghost"}
              >
                Import from sandbox
              </Button>
            </div>

            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                Target chat sandbox (optional)
              </label>
              <Select onValueChange={setSandboxChatId} value={sandboxChatId}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto-detect active sandbox</SelectItem>
                  {chats.slice(0, 12).map((chat) => (
                    <SelectItem key={chat.id} value={chat.id}>
                      {chat.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                {sandboxMode === "to" ? "Library source path" : "Library destination path"}
              </label>
              <Input
                className="h-8 font-mono text-xs"
                onChange={(event) => setSandboxVfsPath(event.target.value)}
                placeholder="/projects/apollo/charter.md"
                value={sandboxVfsPath}
              />
            </div>

            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                Sandbox path (within /workspace or C:\workspace)
              </label>
              <Input
                className="h-8 font-mono text-xs"
                onChange={(event) => setSandboxRemotePath(event.target.value)}
                placeholder="/workspace/charter.md"
                value={sandboxRemotePath}
              />
            </div>

            {sandboxMessage ? (
              <p className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-200">
                {sandboxMessage}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                onClick={() => setSandboxOpen(false)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Close
              </Button>
              <Button
                disabled={sandboxBusy || !sandboxVfsPath.trim()}
                onClick={() => void handleSandboxSubmit()}
                size="xs"
                type="button"
              >
                {sandboxBusy
                  ? "Transferring…"
                  : sandboxMode === "to"
                    ? "Copy to sandbox"
                    : "Import file"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
