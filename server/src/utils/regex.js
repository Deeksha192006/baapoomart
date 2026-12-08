/**
 * Escapes all RegExp metacharacters so user-controlled search strings
 * cannot cause ReDoS or inject regex operators in MongoDB $regex queries.
 */
export function escapeRegex(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
