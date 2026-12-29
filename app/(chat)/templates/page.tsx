import { Suspense } from "react";
import { redirect } from "next/navigation";
import { TemplateStudio } from "@/components/templates/template-studio";
import {
  isTemplateSchemaMissingError,
  listTemplatesByUser,
} from "@/lib/db/templates";
import type { ChatTemplateWithVersionsDto } from "@/lib/templates/types";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export default function TemplatesPage() {
  return (
    <Suspense fallback={null}>
      <TemplatesContent />
    </Suspense>
  );
}

async function TemplatesContent() {
  const setupStatus = await getSetupStatus();
  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    redirect("/");
  }

  let initialTemplates: ChatTemplateWithVersionsDto[] = [];
  let migrationRequired = false;

  try {
    initialTemplates = await listTemplatesByUser(viewer.id);
  } catch (error) {
    if (isTemplateSchemaMissingError(error)) {
      migrationRequired = true;
    } else {
      throw error;
    }
  }

  return (
    <TemplateStudio
      initialTemplates={initialTemplates}
      migrationRequired={migrationRequired}
      viewer={viewer}
    />
  );
}
