/**
 * Registers all built-in application approval workflows into the centralized registry.
 * Idempotent — safe to call from cold serverless handlers or unit tests.
 */
import { registerTestimonialWorkflow } from './testimonial.workflow.js';
import { registerUplineCoachWorkflow } from './uplineCoach.workflow.js';
import { registerUserApprovalWorkflows } from './userApprovals.workflow.js';
import { registerOperationalApprovalWorkflows } from './operational.workflow.js';

/**
 * Always re-register so HMR / updated workflow flags (e.g. allowSelfApproval)
 * overwrite the in-memory registry. registerApprovalWorkflow is overwrite-safe.
 */
export function registerAllApprovalWorkflows() {
  registerTestimonialWorkflow();
  registerUplineCoachWorkflow();
  registerUserApprovalWorkflows();
  registerOperationalApprovalWorkflows();
}

export * from './testimonial.workflow.js';
export * from './uplineCoach.workflow.js';
export * from './userApprovals.workflow.js';
export * from './operational.workflow.js';
