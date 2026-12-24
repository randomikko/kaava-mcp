/** Programmatic API: the same engine the MCP server uses, without the protocol. */
export { createServer, type ServerOptions } from './server.js';
export { buildSystem, layersOf, resolveBrief, resolveLayers, type KaavaSystem, type Layers } from './engine/resolve.js';
export { renderTargets, type EmittedFile } from './emit/index.js';
export { auditContrast, type ContrastResult } from './audit.js';
export { auditAccessibility, checkContrast, nearestPassing, type ContrastCheck, type Finding } from './a11y.js';
export { importTheme, type ContrastProblem, type ImportOptions, type ImportResult, type Placement, type Unplaced } from './import/index.js';
export { createScanner, type HardCoded, type ScanKind, type Scanner } from './scan.js';
export { briefSchema, EMIT_TARGETS, type Brief, type EmitTarget } from './schema.js';
export { getStyle, parseStyle, registerStyle, styles, styleSchema, type Style, type StyleId } from './style.js';
export type { Token, TokenGroup, TokenType } from './tokens.js';
export { VERSION } from './version.js';
