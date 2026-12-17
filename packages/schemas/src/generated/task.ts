// Generated from task.schema.json by src/generate.ts. Do not edit.

export type Text = string;
export type Path = string;
export type Paths = Path[];
export type Texts = Text[];

export interface Task {
  schema: 1;
  project: Text;
  goal: string;
  risk: "R0" | "R1" | "R2" | "R3";
  budget_micro_usd?: number;
  plan_id?: string;
  kind: "feature" | "bugfix" | "docs" | "research" | "prd" | "design" | "plan" | "decision";
  workflow: string;
  change_scope?: {
    modify?: Paths;
    create?: {
      path: Path;
      role?: Text;
      interface?: Text;
    }[];
    allowed_dirs?: Paths;
  };
  token_budget?: number;
  model_tier?: "small" | "standard" | "frontier";
  paths?: Paths;
  depends_on?: Texts;
  non_goals?: Texts;
  /**
   * @minItems 1
   */
  acceptance: {
    id: string;
    given: Text;
    when: Text;
    then: Text;
    verify: {
      kind: "test" | "command" | "manual";
      ref: Text;
    };
  }[];
}
