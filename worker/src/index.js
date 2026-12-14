// Worker entry. Only the default export lives here: workerd treats every named export of the
// entry module as a handler, so the logic and its testable helpers are in ocr.js.
import { handle } from './ocr.js';

export default {
  fetch: (request, env) => handle(request, env),
};
