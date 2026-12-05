type Provider = 'claude' | 'codex';
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function requireProvider(value: unknown): Provider {
  if (value !== 'claude' && value !== 'codex') throw new Error('Invalid provider');
  return value;
}
function requireString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`Invalid ${label}`);
  return value;
}

// The Claude Code permission modes a user may pick per conversation.
export const permissionModes = ['default', 'acceptEdits', 'plan', 'bypassPermissions'] as const;
export type PermissionMode = (typeof permissionModes)[number];
export function isPermissionMode(value: unknown): value is PermissionMode {
  return permissionModes.some((mode) => mode === value);
}

export type ModelOption = {
  id: string;
  label: string;
  description: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault?: boolean;
};
export type SkillOption = {
  id: string;
  name: string;
  description: string;
  provider: Provider;
  scope: string;
};
export type ComposerOptions = {
  provider: Provider;
  models: ModelOption[];
  skills: SkillOption[];
  notices: string[];
  // Claude: the mode the user's settings start in; null for Codex, whose config.toml decides.
  permissionMode: string | null;
};
export function parseComposerOptions(value: unknown): ComposerOptions {
  if (
    !isRecord(value) ||
    !Array.isArray(value.models) ||
    !Array.isArray(value.skills) ||
    !Array.isArray(value.notices) ||
    !value.notices.every((item) => typeof item === 'string') ||
    !(
      value.permissionMode === null ||
      (typeof value.permissionMode === 'string' && value.permissionMode.length <= 40)
    )
  )
    throw new Error('Invalid composer options');
  const provider = requireProvider(value.provider);
  const models = value.models.map((model): ModelOption => {
    if (
      !isRecord(model) ||
      typeof model.description !== 'string' ||
      !Array.isArray(model.efforts) ||
      !model.efforts.every((effort) => typeof effort === 'string') ||
      !(model.defaultEffort === null || typeof model.defaultEffort === 'string') ||
      !(model.isDefault === undefined || typeof model.isDefault === 'boolean')
    )
      throw new Error('Invalid model option');
    return {
      id: requireString(model.id, 'model', 200),
      label: requireString(model.label, 'model label', 300),
      description: model.description,
      efforts: model.efforts,
      defaultEffort: model.defaultEffort,
      ...(model.isDefault === undefined ? {} : { isDefault: model.isDefault }),
    };
  });
  const skills = value.skills.map((skill): SkillOption => {
    if (
      !isRecord(skill) ||
      typeof skill.description !== 'string' ||
      typeof skill.scope !== 'string' ||
      skill.provider !== provider
    )
      throw new Error('Invalid skill option');
    return {
      id: requireString(skill.id, 'skill', 200),
      name: requireString(skill.name, 'skill name', 200),
      description: skill.description,
      scope: skill.scope,
      provider,
    };
  });
  return { provider, models, skills, notices: value.notices, permissionMode: value.permissionMode };
}
