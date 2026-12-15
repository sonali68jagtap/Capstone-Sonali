import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
/** Each schema is compiled once: compiling is far slower than validating. */
const compiled = new WeakMap<object, ValidateFunction>();

export interface SchemaCheck {
  valid: boolean;
  errors: string[];
}

/** Validate any value against a JSON Schema and return readable error messages. */
export function validateSchema(data: unknown, schema: object): SchemaCheck {
  let validate = compiled.get(schema);
  if (!validate) {
    validate = ajv.compile(schema);
    compiled.set(schema, validate);
  }
  const valid = validate(data) as boolean;
  return { valid, errors: (validate.errors ?? []).map(formatError) };
}

function formatError(error: ErrorObject): string {
  return `${error.instancePath || '(root)'} ${error.message ?? 'is invalid'}`;
}
