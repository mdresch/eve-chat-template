// Opts into the `Workflow` tool: the model can write JS that orchestrates
// parallel/sequential calls to its own subagents (the built-in `agent`
// copy-of-root, or declared subagents such as pmbok-specialist) as one
// durable step. See eve's workflows guide.
import { workflow } from "eve/tools/workflow";

export default workflow();
