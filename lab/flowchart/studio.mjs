// Use the same generated modules and module identities as Program Trace Studio.
export {
  compile,
  initialState,
  step,
  finish,
} from "../../program-trace/studio/runtime.js?v=20261210-lecture";
export { parseProgram } from "../../program-trace/studio/parser.js?v=20261210-lecture";
export { statement } from "../../program-trace/studio/builder-model.js?v=20261210-lecture";
export { expressionText } from "../../program-trace/studio/expressions.js?v=20261210-lecture";
export {
  validateDraft,
  validateSettings,
  defaultInput,
  validateInput,
  parseDocument as parseStudioDocument,
} from "../../program-trace/studio/documents.js?v=20261210-lecture";
export {
  encodeShare as encodeProgram,
  decodeShare as decodeProgram,
} from "../../program-trace/studio/sharing.js?v=20261210-lecture";
export { validName } from "../../program-trace/studio/errors.js";
export { formatValue } from "../../program-trace/studio/values.js";

export { settingsEditor } from "../../program-trace/studio/input-settings.js?v=20261210-lecture";
