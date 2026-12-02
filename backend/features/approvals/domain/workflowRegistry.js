/**
 * Configurable workflow registry for the centralized approval system.
 * Any feature (current or future) registers its workflow definition once
 * with `registerApprovalWorkflow(type, definition)`.
 */
import { DEFAULT_APPROVAL_TTL_MS } from './approval.rules.js';

/**
 * Create an isolated workflow registry instance (useful for testing or
 * scoped dependency injection alongside the default app-wide registry).
 */
export function createWorkflowRegistry() {
  const workflows = new Map();

  function register(type, definition = {}) {
    const key = String(type || '').trim();
    if (!key) {
      throw new Error('Workflow approvalType must be a non-empty string');
    }
    const normalized = {
      type: key,
      label: String(definition.label || key).trim(),
      defaultExpiresInMs: Number(definition.defaultExpiresInMs) > 0
        ? Number(definition.defaultExpiresInMs)
        : DEFAULT_APPROVAL_TTL_MS,
      allowMultiplePending: definition.allowMultiplePending === true,
      allowSelfApproval: definition.allowSelfApproval === true,
      authorizeApprover: typeof definition.authorizeApprover === 'function'
        ? definition.authorizeApprover
        : null,
      buildEmailContent: typeof definition.buildEmailContent === 'function'
        ? definition.buildEmailContent
        : null,
      onApprove: typeof definition.onApprove === 'function'
        ? definition.onApprove
        : null,
      onReject: typeof definition.onReject === 'function'
        ? definition.onReject
        : null,
      onCancel: typeof definition.onCancel === 'function'
        ? definition.onCancel
        : null,
    };
    workflows.set(key, normalized);
    return normalized;
  }

  function get(type) {
    const key = String(type || '').trim();
    return workflows.get(key) || null;
  }

  function has(type) {
    return workflows.has(String(type || '').trim());
  }

  function list() {
    return [...workflows.keys()];
  }

  function clear() {
    workflows.clear();
  }

  return { register, get, has, list, clear };
}

const defaultRegistry = createWorkflowRegistry();

export function registerApprovalWorkflow(type, definition) {
  return defaultRegistry.register(type, definition);
}

export function getApprovalWorkflow(type) {
  return defaultRegistry.get(type);
}

export function hasApprovalWorkflow(type) {
  return defaultRegistry.has(type);
}

export function listApprovalWorkflowTypes() {
  return defaultRegistry.list();
}

export function getDefaultWorkflowRegistry() {
  return defaultRegistry;
}
