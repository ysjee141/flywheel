// Generated from module.schema.json by src/generate.ts. Do not edit.

export type ModuleId = string;
export type Text = string;
export type ModuleIds = ModuleId[];
export type Name = string;
export type Path = string;
export type Texts = Text[];
export type Paths = Path[];
export type Action = string;
/**
 * @minItems 1
 */
export type Actors = Name[];
export type Names = Name[];

export interface Module {
  schema: 1;
  id: ModuleId;
  version: string;
  layer: "company" | "project" | "memory";
  title: Text;
  depends_on?: ModuleIds;
  optional_depends_on?: ModuleIds;
  agents?: {
    id: Name;
    prompt: Path;
    tools?: Texts;
  }[];
  skills?: (
    | Path
    | {
        vendor: Name;
      }
  )[];
  workflows?: Paths;
  templates?: Paths;
  evals?: Paths;
  memory?: {
    read?: Texts;
    write_proposal?: Texts;
  };
  owns?: Paths;
  hitl?: {
    gate: Action;
    level: "L0" | "L1" | "L2" | "L3";
  }[];
  scripts?: {
    id: Name;
    path: Path;
    sha256: string;
  }[];
  roles_external?: string[];
  gates?: {
    [k: string]: Texts;
  };
  panels?: {
    id: Name;
    question: Text;
    metric: Text;
    unit: Text;
    basis: Text;
    source: Text;
    max_age_hours: number;
    next_action: Text;
    min_sample?: number;
    counter_metric?: Text;
  }[];
  /**
   * @minItems 1
   */
  scopes?: ("company" | "service")[];
  makers?: Actors;
  reviewers?: Actors;
  records?: Names;
  approvals?: Action[];
}
