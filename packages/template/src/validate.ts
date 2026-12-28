export type ValidationLevel = 'error' | 'warning';

export interface ValidationResult {
  level: ValidationLevel;
  message: string;
  field?: string;
}

/** Shared messages so CLI and tests stay in sync with the validator. */
export const TEMPLATE_MESSAGES = {
  NOT_OBJECT: 'template data must be a non-null object',
  TITLE_REQUIRED: 'title is required and must be a non-empty string',
  PREVIEW_TYPE: 'preview should be a string when present',
  PREVIEW_TEXT_TYPE: 'previewText should be a string when present',
  BODY_TYPE: 'bodyContent must be a string when present',
} as const;

/**
 * Pure validation for common template data shapes.
 * Returns structured results instead of printing, so callers (CLI, pipelines)
 * can decide how to present them.
 */
export function validateTemplateData(data: unknown): ValidationResult[] {
  const results: ValidationResult[] = [];

  if (data == null || typeof data !== 'object') {
    results.push({
      level: 'error',
      message: TEMPLATE_MESSAGES.NOT_OBJECT,
    });
    return results;
  }

  const d = data as Record<string, unknown>;

  if (typeof d.title !== 'string' || d.title.trim() === '') {
    results.push({
      level: 'error',
      field: 'title',
      message: TEMPLATE_MESSAGES.TITLE_REQUIRED,
    });
  }

  if (d.preview != null && typeof d.preview !== 'string') {
    results.push({
      level: 'warning',
      field: 'preview',
      message: TEMPLATE_MESSAGES.PREVIEW_TYPE,
    });
  }

  if (d.previewText != null && typeof d.previewText !== 'string') {
    results.push({
      level: 'warning',
      field: 'previewText',
      message: TEMPLATE_MESSAGES.PREVIEW_TEXT_TYPE,
    });
  }

  if (d.bodyContent != null && typeof d.bodyContent !== 'string') {
    results.push({
      level: 'error',
      field: 'bodyContent',
      message: TEMPLATE_MESSAGES.BODY_TYPE,
    });
  }

  return results;
}

/** True when any result has level === 'error'. */
export function hasErrors(results: readonly ValidationResult[]): boolean {
  return results.some((r) => r.level === 'error');
}
