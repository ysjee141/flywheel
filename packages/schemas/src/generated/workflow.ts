// Generated from workflow.schema.json by src/generate.ts. Do not edit.

export type Name = string;
export type Names = Name[];

export interface Workflow {
  schema: 1;
  id: Name;
  applies_to: {
    /**
     * @minItems 1
     */
    kinds: ("feature" | "bugfix" | "docs" | "research" | "prd" | "design" | "plan" | "decision")[];
    max_risk: "R0" | "R1" | "R2" | "R3";
  };
  /**
   * @minItems 1
   */
  steps: Step[];
  on_fail?: {
    [k: string]: Name;
  };
}
export interface Step {
  id: Name;
  kind: "make" | "check" | "review" | "gate";
  role?: string;
  run?: string;
  gate?: string;
  model_tier?: "small" | "standard" | "frontier";
  inputs?: Names;
  outputs?: Names;
}
