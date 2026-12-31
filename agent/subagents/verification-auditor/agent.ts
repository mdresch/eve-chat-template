import { google } from "@ai-sdk/google";
import { defineAgent } from "eve";
import { definePerUserModel } from "@/agent/model-config";

export default defineAgent({
  description:
    "Isolated requirement-vs-artifact verification auditor. Use only when an independent context window is needed to cross-check claims, metrics, or requirements against source artifacts without writer confirmation bias.",
  model: definePerUserModel(google("gemini-2.5-flash")),
});
