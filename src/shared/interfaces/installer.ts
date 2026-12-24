import type {
  InstallerMeta,
  InstallerResultSummary,
  ParamField,
  PreflightResult,
  VerifyResult,
  VersionOption
} from '../types'

export interface PlanStep {
  id: string
  title: string
  description?: string
  /** Bash script. Must read user values from NX_* environment variables, never from interpolation. */
  script: string
  /** Optional bash verification run after the step succeeds. */
  verify?: string
  env?: Record<string, string>
}

export interface InstallerExecResult {
  stdout: string
  stderr: string
  code: number
}

export interface InstallerContext {
  vps: {
    id: string
    name: string
    host: string
    port: number
    username: string
    domain: string
  }
  params: Record<string, string>
  version: string
  /** Previously installed version when update() runs (needed for upgrade paths). */
  fromVersion?: string
  isSimulation: boolean
  exec: (command: string, opts?: { sudo?: boolean; timeoutMs?: number }) => Promise<InstallerExecResult>
}

export interface PlanResult {
  steps: PlanStep[]
  meta: InstallerMeta
}

/**
 * Common interface for every installer module.
 * Methods that a module cannot support are simply omitted (the UI then shows "À venir").
 */
export interface InstallerModule {
  id: string
  softwareId: string
  name: string
  fields: ParamField[]
  getAvailableVersions(): Promise<VersionOption[]>
  validateRequirements(ctx: InstallerContext): Promise<PreflightResult>
  generatePlan(ctx: InstallerContext): PlanResult | Promise<PlanResult>
  verifyInstallation(ctx: InstallerContext): Promise<VerifyResult>
  getStatus?(ctx: InstallerContext): Promise<VerifyResult>
  getResultSummary(ctx: InstallerContext, verify?: VerifyResult): InstallerResultSummary
  /** Steps to update the installed service to ctx.version, preserving data and configuration. */
  update?(ctx: InstallerContext): Promise<PlanStep[]>
  uninstall?(ctx: InstallerContext): Promise<PlanStep[]>
  rollback?(ctx: InstallerContext): Promise<void>
}
