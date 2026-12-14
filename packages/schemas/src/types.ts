// Shapes after schema validation (module.schema.json, workflow.schema.json); only the fields semantic rules read.
export type Tier = "small" | "standard" | "frontier";

export interface Module {
  id: string;
  layer: "company" | "project" | "memory";
  depends_on?: string[];
  agents?: { id: string }[];
  scripts?: { id: string }[];
  roles_external?: string[];
  makers?: string[];
  reviewers?: string[];
}

export interface Step {
  id: string;
  kind: "make" | "check" | "review" | "gate";
  role?: string;
  run?: string;
  gate?: string;
  model_tier?: Tier;
}

export interface Workflow { id: string; steps: Step[]; on_fail?: Record<string, string> }

/** roleTiers: model_tier from each role spec (agents/*.yaml, §6.7.1), supplied by the Registry (DS-17). */
export interface SemanticContext { module?: Module; roleTiers?: Record<string, Tier> }
