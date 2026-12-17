import type { Module } from "./generated/module.ts";
import type { Step } from "./generated/workflow.ts";

export type { Module } from "./generated/module.ts";
export type { Task } from "./generated/task.ts";
export type { Step, Workflow } from "./generated/workflow.ts";
export type Tier = NonNullable<Step["model_tier"]>;

/** roleTiers: model_tier from each role spec (agents/*.yaml, §6.7.1), supplied by the Registry (DS-17). */
export interface SemanticContext { module?: Module; roleTiers?: Record<string, Tier> }
