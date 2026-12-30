import { Suspense } from "react";
import { redirect } from "next/navigation";
import { LibraryWorkspace } from "@/components/library/library-workspace";
import { isVfsSchemaMissingError, listVfsTree } from "@/lib/db/vfs";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export default function LibraryPage() {
  return (
    <Suspense fallback={null}>
      <LibraryContent />
    </Suspense>
  );
}

async function LibraryContent() {
  const setupStatus = await getSetupStatus();
  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    redirect("/");
  }

  let initialFolders: Awaited<ReturnType<typeof listVfsTree>>["folders"] = [];
  let initialFiles: Awaited<ReturnType<typeof listVfsTree>>["files"] = [];
  let migrationRequired = false;

  try {
    const tree = await listVfsTree(viewer.id, {
      folderPath: "/",
      recursive: true,
    });
    initialFolders = tree.folders;
    initialFiles = tree.files;
  } catch (error) {
    if (isVfsSchemaMissingError(error)) {
      migrationRequired = true;
    } else {
      throw error;
    }
  }

  return (
    <LibraryWorkspace
      initialFiles={initialFiles}
      initialFolders={initialFolders}
      migrationRequired={migrationRequired}
    />
  );
}
