export type InputFormFieldOption = {
  readonly id: string;
  readonly label: string;
};

export type InputFormField =
  | {
      readonly kind: "text";
      readonly name: string;
      readonly label: string;
      readonly required?: boolean;
      readonly placeholder?: string;
      readonly minLength?: number;
      readonly maxLength?: number;
      readonly pattern?: string;
    }
  | {
      readonly kind: "number";
      readonly name: string;
      readonly label: string;
      readonly required?: boolean;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
    }
  | {
      readonly kind: "multi-select";
      readonly name: string;
      readonly label: string;
      readonly required?: boolean;
      readonly options: readonly InputFormFieldOption[];
    };

export type InputFormSpec = {
  readonly fields: readonly InputFormField[];
};

export type InputFormValues = Record<string, string | string[]>;

export type InputFormValidationResult = {
  readonly valid: boolean;
  readonly errors: Record<string, string>;
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const FENCED_FORM_PATTERN = /```eve-form\s*\r?\n([\s\S]*?)\r?\n```/;
const STEP_TOLERANCE = 1e-9;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function parseField(raw: unknown): InputFormField | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  const kind = rec.kind;
  const name = typeof rec.name === "string" ? rec.name.trim() : "";
  const label = typeof rec.label === "string" ? rec.label.trim() : "";
  if (!name || !label || FORBIDDEN_KEYS.has(name)) {
    return null;
  }
  const required = typeof rec.required === "boolean" ? rec.required : undefined;

  if (kind === "text") {
    return {
      kind: "text",
      name,
      label,
      required,
      placeholder:
        typeof rec.placeholder === "string" ? rec.placeholder : undefined,
      minLength:
        typeof rec.minLength === "number" && Number.isFinite(rec.minLength)
          ? rec.minLength
          : undefined,
      maxLength:
        typeof rec.maxLength === "number" && Number.isFinite(rec.maxLength)
          ? rec.maxLength
          : undefined,
      pattern: typeof rec.pattern === "string" ? rec.pattern : undefined,
    };
  }

  if (kind === "number") {
    return {
      kind: "number",
      name,
      label,
      required,
      min:
        typeof rec.min === "number" && Number.isFinite(rec.min)
          ? rec.min
          : undefined,
      max:
        typeof rec.max === "number" && Number.isFinite(rec.max)
          ? rec.max
          : undefined,
      step:
        typeof rec.step === "number" && Number.isFinite(rec.step) && rec.step > 0
          ? rec.step
          : undefined,
    };
  }

  if (kind === "multi-select") {
    if (!Array.isArray(rec.options) || rec.options.length === 0) {
      return null;
    }
    const options: InputFormFieldOption[] = [];
    for (const opt of rec.options) {
      const optRec = asRecord(opt);
      if (!optRec) return null;
      const id = typeof optRec.id === "string" ? optRec.id.trim() : "";
      const optLabel =
        typeof optRec.label === "string" ? optRec.label.trim() : "";
      if (!id || !optLabel) return null;
      options.push({ id, label: optLabel });
    }
    return {
      kind: "multi-select",
      name,
      label,
      required,
      options,
    };
  }

  return null;
}

function parseSpecFromJsonObject(parsed: unknown): InputFormSpec | null {
  const rec = asRecord(parsed);
  if (!rec) return null;

  const formRec = asRecord(rec.form);
  const rawFields = Array.isArray(rec.fields)
    ? rec.fields
    : formRec && Array.isArray(formRec.fields)
      ? formRec.fields
      : null;

  if (!rawFields || rawFields.length === 0) {
    return null;
  }

  const fields: InputFormField[] = [];
  const seenNames = new Set<string>();
  for (const rawField of rawFields) {
    const field = parseField(rawField);
    if (!field || seenNames.has(field.name)) {
      return null;
    }
    seenNames.add(field.name);
    fields.push(field);
  }

  return { fields };
}

/**
 * Detects and validates an optional structured form spec encoded in an
 * `input.requested` prompt (either a fenced ```` ```eve-form ```` block or a
 * raw JSON object containing `fields` / `form.fields`). Returns `null` when
 * no valid form is present so existing single-select/text prompts render as-is.
 */
export function parseInputFormSpec(prompt: string): {
  readonly promptText: string;
  readonly spec: InputFormSpec;
} | null {
  if (!prompt || typeof prompt !== "string") {
    return null;
  }

  const fencedMatch = FENCED_FORM_PATTERN.exec(prompt);
  if (fencedMatch) {
    try {
      const parsed = JSON.parse(fencedMatch[1]!) as unknown;
      const spec = parseSpecFromJsonObject(parsed);
      if (!spec) return null;
      const promptText = prompt.replace(fencedMatch[0], "").trim();
      return { promptText, spec };
    } catch {
      return null;
    }
  }

  const trimmed = prompt.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const spec = parseSpecFromJsonObject(parsed);
      if (!spec) return null;
      const rec = asRecord(parsed);
      const promptText = typeof rec?.prompt === "string" ? rec.prompt.trim() : "";
      return { promptText, spec };
    } catch {
      return null;
    }
  }

  return null;
}

export function getInitialInputFormValues(
  fields: readonly InputFormField[],
): InputFormValues {
  const values: InputFormValues = {};
  for (const field of fields) {
    values[field.name] = field.kind === "multi-select" ? [] : "";
  }
  return values;
}

export function validateInputFormValues(
  fields: readonly InputFormField[],
  values: Readonly<InputFormValues>,
): InputFormValidationResult {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const rawValue = Object.prototype.hasOwnProperty.call(values, field.name)
      ? values[field.name]
      : undefined;

    if (field.kind === "text") {
      const text = typeof rawValue === "string" ? rawValue.trim() : "";
      if (field.required && text.length === 0) {
        errors[field.name] = `${field.label} is required.`;
        continue;
      }
      if (text.length > 0) {
        if (field.minLength !== undefined && text.length < field.minLength) {
          errors[field.name] = `${field.label} must be at least ${field.minLength} characters.`;
          continue;
        }
        if (field.maxLength !== undefined && text.length > field.maxLength) {
          errors[field.name] = `${field.label} must be at most ${field.maxLength} characters.`;
          continue;
        }
        if (field.pattern) {
          try {
            const regex = new RegExp(field.pattern);
            if (!regex.test(text)) {
              errors[field.name] = `${field.label} does not match the required format.`;
            }
          } catch {
            errors[field.name] = `${field.label} has an invalid validation pattern.`;
          }
        }
      }
      continue;
    }

    if (field.kind === "number") {
      const rawText = typeof rawValue === "string" ? rawValue.trim() : "";
      if (field.required && rawText.length === 0) {
        errors[field.name] = `${field.label} is required.`;
        continue;
      }
      if (rawText.length > 0) {
        const num = Number(rawText);
        if (!Number.isFinite(num)) {
          errors[field.name] = `${field.label} must be a valid number.`;
          continue;
        }
        if (field.min !== undefined && num < field.min) {
          errors[field.name] = `${field.label} must be at least ${field.min}.`;
          continue;
        }
        if (field.max !== undefined && num > field.max) {
          errors[field.name] = `${field.label} must be at most ${field.max}.`;
          continue;
        }
        if (field.step !== undefined) {
          const base = field.min ?? 0;
          const quotient = (num - base) / field.step;
          if (Math.abs(quotient - Math.round(quotient)) > STEP_TOLERANCE) {
            errors[field.name] = `${field.label} must be in increments of ${field.step}.`;
          }
        }
      }
      continue;
    }

    if (field.kind === "multi-select") {
      const selected = Array.isArray(rawValue) ? rawValue : [];
      if (field.required && selected.length === 0) {
        errors[field.name] = `Select at least one option for ${field.label}.`;
        continue;
      }
      const validIds = new Set(field.options.map((opt) => opt.id));
      const invalidId = selected.find((id) => !validIds.has(id));
      if (invalidId !== undefined) {
        errors[field.name] = `Invalid option "${invalidId}" for ${field.label}.`;
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function serializeInputFormResponse(
  fields: readonly InputFormField[],
  values: Readonly<InputFormValues>,
): string {
  const payload: Record<string, unknown> = {};
  for (const field of fields) {
    const rawValue = Object.prototype.hasOwnProperty.call(values, field.name)
      ? values[field.name]
      : undefined;
    if (field.kind === "number") {
      const text = typeof rawValue === "string" ? rawValue.trim() : "";
      payload[field.name] = text === "" ? null : Number(text);
    } else if (field.kind === "multi-select") {
      payload[field.name] = Array.isArray(rawValue) ? [...rawValue] : [];
    } else {
      payload[field.name] = typeof rawValue === "string" ? rawValue.trim() : "";
    }
  }
  return JSON.stringify(payload);
}

export function parseInputFormResponseSummary(
  fields: readonly InputFormField[],
  responseText: string | undefined,
): readonly { readonly label: string; readonly displayValue: string }[] | null {
  if (!responseText) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseText) as unknown;
  } catch {
    return null;
  }
  const rec = asRecord(parsed);
  if (!rec) return null;

  return fields.map((field) => {
    const value = Object.prototype.hasOwnProperty.call(rec, field.name)
      ? rec[field.name]
      : undefined;
    if (field.kind === "multi-select" && Array.isArray(value)) {
      const labelMap = new Map(field.options.map((opt) => [opt.id, opt.label]));
      const labels = value.map((item) => labelMap.get(String(item)) ?? String(item));
      return {
        label: field.label,
        displayValue: labels.length > 0 ? labels.join(", ") : "—",
      };
    }
    if (value === null || value === undefined || value === "") {
      return { label: field.label, displayValue: "—" };
    }
    return { label: field.label, displayValue: String(value) };
  });
}
