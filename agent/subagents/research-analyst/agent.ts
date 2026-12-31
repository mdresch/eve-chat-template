import { google } from "@ai-sdk/google";
import { defineAgent } from "eve";
import { definePerUserModel } from "@/agent/model-config";

export default defineAgent({
  description:
    "Context-boundary research specialist for breadth-first multi-source investigation over independent workspace and web sources. Returns a structured evidence brief with strict https:// citations and unedited excerpts.",
  model: definePerUserModel(google("gemini-2.5-flash")),
});
